package app

import (
	"bytes"
	"errors"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/protoadapt"
)

// Feishu's pbbp2.proto schema. The acknowledgement echoes the received envelope,
// including any extension fields, and replaces the event payload with a result.
// https://github.com/larksuite/oapi-sdk-go/blob/v3.14.0/ws/pbbp2.pb.go
type feishuSocketFrame struct {
	SeqID            *uint64              `protobuf:"varint,1,req,name=SeqID"`
	LogID            *uint64              `protobuf:"varint,2,req,name=LogID"`
	Service          *int32               `protobuf:"varint,3,req,name=service"`
	Method           *int32               `protobuf:"varint,4,req,name=method"`
	Headers          []*feishuFrameHeader `protobuf:"bytes,5,rep,name=headers"`
	Payload          []byte               `protobuf:"bytes,8,opt,name=payload"`
	XXX_unrecognized []byte
}

type feishuFrameHeader struct {
	Key   *string `protobuf:"bytes,1,req,name=key"`
	Value *string `protobuf:"bytes,2,req,name=value"`
}

func (f *feishuSocketFrame) Reset()       { *f = feishuSocketFrame{} }
func (*feishuSocketFrame) String() string { return "Feishu socket frame" }
func (*feishuSocketFrame) ProtoMessage()  {}
func (h *feishuFrameHeader) Reset()       { *h = feishuFrameHeader{} }
func (*feishuFrameHeader) String() string { return "Feishu frame header" }
func (*feishuFrameHeader) ProtoMessage()  {}

func (f *feishuSocketFrame) bytes() ([]byte, error) {
	return proto.Marshal(protoadapt.MessageV2Of(f))
}

func (f *feishuSocketFrame) decode(data []byte) error {
	return proto.Unmarshal(data, protoadapt.MessageV2Of(f))
}

func (f *feishuSocketFrame) header(key string) string {
	for _, h := range f.Headers {
		if h.Key != nil && *h.Key == key && h.Value != nil {
			return *h.Value
		}
	}
	return ""
}

func (f *feishuSocketFrame) addHeader(key, value string) {
	f.Headers = append(f.Headers, &feishuFrameHeader{&key, &value})
}

const feishuMaxEventBytes = 1 << 20

type feishuPartialEvent struct {
	pieces      [][]byte
	count, size int
	until       time.Time
}

type feishuFragments map[string]*feishuPartialEvent

func (fragments feishuFragments) add(id string, count, index int, piece []byte, now time.Time) ([]byte, error) {
	for key, pending := range fragments {
		if !now.Before(pending.until) {
			delete(fragments, key)
		}
	}
	if count == 1 && index == 0 && len(piece) <= feishuMaxEventBytes {
		return piece, nil
	}
	if id == "" || count < 2 || count > 64 || index < 0 || index >= count || len(piece) == 0 {
		return nil, errors.New("invalid Feishu event fragments")
	}
	pending := fragments[id]
	if pending == nil {
		if len(fragments) >= 16 {
			return nil, errors.New("too many incomplete Feishu events")
		}
		pending = &feishuPartialEvent{pieces: make([][]byte, count), until: now.Add(5 * time.Second)}
		fragments[id] = pending
	}
	if len(pending.pieces) != count {
		return nil, errors.New("inconsistent Feishu event fragments")
	}
	if pending.pieces[index] == nil {
		pending.count++
		pending.size += len(piece)
		if pending.size > feishuMaxEventBytes {
			return nil, errors.New("Feishu event exceeds size limit")
		}
		pending.pieces[index] = piece
	}
	if pending.count != count {
		return nil, nil
	}
	delete(fragments, id)
	return bytes.Join(pending.pieces, nil), nil
}
