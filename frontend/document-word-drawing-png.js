// PNG iTXt (uncompressed UTF-8). Keeping the source in the image ties it to
// the right drawing even if Word reorders pictures or reuses image parts.
const signature=[137,80,78,71,13,10,26,10];
const header=new TextEncoder().encode('PM-Software.Drawing.v1\0\0\0\0\0');
const textType=[105,84,88,116];
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let bit=0;bit<8;bit++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n>>>0;
});
function crc(data){
  let n=0xffffffff;
  for(const byte of data)n=crcTable[(n^byte)&255]^(n>>>8);
  return (n^0xffffffff)>>>0;
}
function matches(bytes,prefix,offset=0){return prefix.every((b,i)=>bytes[offset+i]===b);}
function read32(bytes,offset=0){return new DataView(bytes.buffer,bytes.byteOffset+offset,4).getUint32(0);}

// Return the chunk's offset and length (including its header and checksum).
function findSource(read,length){
  if(length<33 || !matches(read(0,8),signature))return null;
  let offset=8;
  while(offset+12<=length){
    const chunk=read(offset,8),size=read32(chunk);
    if(size>length-offset-12)return null;
    if(size>=header.length && size<=8_000_000+header.length && matches(chunk,textType,4) && matches(read(offset+8,header.length),header)){
      return {offset,length:size+12};
    }
    offset+=size+12;
  }
  return null;
}
export function embedDrawingSource(bytes,source){
  if(!source || source.length>2_000_000 || !matches(bytes,signature) || bytes.length<33)return bytes;
  const json=new TextEncoder().encode(source),size=header.length+json.length;
  const chunk=new Uint8Array(size+12),view=new DataView(chunk.buffer);
  view.setUint32(0,size);chunk.set(textType,4);chunk.set(header,8);chunk.set(json,8+header.length);
  view.setUint32(8+size,crc(chunk.subarray(4,8+size)));
  const old=findSource((i,n)=>bytes.subarray(i,i+n),bytes.length);
  const start=old?.offset ?? 33,end=start+(old?.length ?? 0);
  const output=new Uint8Array(bytes.length+chunk.length-(end-start));
  output.set(bytes.subarray(0,start));output.set(chunk,start);output.set(bytes.subarray(end),start+chunk.length);
  return output;
}
export function drawingSourceFromImage(src){
  const prefix='data:image/png;base64,';
  if(!src?.startsWith(prefix))return null;
  const encoded=src.slice(prefix.length);
  const length=Math.floor(encoded.length*3/4)-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0);
  // Inspect chunk headers directly in the data URL. Ordinary image data is
  // skipped, without allocating a second copy of large PNGs on import.
  function read(i,n){
    const from=Math.floor(i/3),to=Math.ceil((i+n)/3);
    const raw=atob(encoded.slice(from*4,to*4)),skip=i%3;
    return Uint8Array.from(raw.slice(skip,skip+n),s=>s.charCodeAt(0));
  }
  try{
    const chunk=findSource(read,length);
    if(!chunk)return null;
    const bytes=read(chunk.offset,chunk.length);
    if(crc(bytes.subarray(4,-4))!==read32(bytes,bytes.length-4))return null;
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(8+header.length,-4));
  }catch{return null;}
}
