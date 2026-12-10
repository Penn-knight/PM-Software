package app

import (
	"context"
	"encoding/json"
	"log"
	"sync"
	"time"
)

type groupSocketRoute struct{ room, sender string }
type groupSocketBot struct {
	secret string
	routes map[groupSocketRoute]int64
}

func (app *App) groupSocketSettings(channel string) (map[string]groupSocketBot, error) {
	ids, err := app.store.GroupBotProjectIDs(channel)
	if err != nil {
		return nil, err
	}
	bots := make(map[string]groupSocketBot)
	for _, id := range ids {
		settings, err := app.store.ProjectAPISettings(id)
		if err != nil {
			// A partial snapshot cannot establish whether another project claims this route.
			return nil, err
		}
		conf, botID := groupConnection(settings, channel)
		if botID == "" {
			continue
		}
		route := groupSocketRoute{conf["room_id"], conf["sender_id"]}
		secretKey := "wecom_bot_secret"
		if channel == "feishu" {
			if settings["fs_transport"] != "long_connection" {
				continue
			}
			secretKey = "fs_app_secret"
		} else if route.room == "" || route.sender == "" {
			continue
		}
		if settings[secretKey] == "" {
			continue
		}
		secret := app.groupSecret(id, settings, secretKey)
		bot, exists := bots[botID]
		if !exists {
			bot = groupSocketBot{secret: secret, routes: make(map[groupSocketRoute]int64)}
		} else if bot.secret != secret {
			bot.secret = ""
		}
		// Feishu validates the connection before the user binds a group or a sender.
		if route.room != "" && route.sender != "" {
			if _, duplicate := bot.routes[route]; duplicate {
				bot.routes[route] = 0
			} else {
				bot.routes[route] = id
			}
		}
		bots[botID] = bot
	}
	return bots, nil
}

// RunGroupBots owns the outbound connections. Changing or disabling a credential
// closes its old connection. Message routing uses a fresh configuration snapshot
// so revoked bindings and newly ambiguous routes take effect before a write.
func (app *App) RunGroupBots(ctx context.Context) {
	var managers sync.WaitGroup
	managers.Go(func() { app.manageGroupSockets(ctx, "feishu", app.serveFeishuBot) })
	app.manageGroupSockets(ctx, "wecom_bot", app.serveWeComBot)
	managers.Wait()
}

func (app *App) manageGroupSockets(ctx context.Context, channel string, serve func(context.Context, string, string)) {
	type worker struct {
		secret string
		stop   context.CancelFunc
		done   chan struct{}
	}
	active := make(map[string]worker)
	var workers sync.WaitGroup
	defer workers.Wait()
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	for ctx.Err() == nil {
		bots, err := app.groupSocketSettings(channel)
		if err == nil {
			for id, w := range active {
				if bots[id].secret != w.secret {
					w.stop()
					<-w.done
					delete(active, id)
				}
			}
			for id, bot := range bots {
				if _, exists := active[id]; exists || bot.secret == "" {
					continue
				}
				runCtx, cancel := context.WithCancel(ctx)
				w := worker{bot.secret, cancel, make(chan struct{})}
				active[id] = w
				workers.Go(func() {
					defer close(w.done)
					defer cancel()
					serve(runCtx, id, bot.secret)
				})
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (app *App) serveFeishuBot(ctx context.Context, appID, secret string) {
	var inFlight sync.WaitGroup
	defer inFlight.Wait()
	handle := func(eventCtx context.Context, payload []byte) error {
		var event feishuEvent
		if err := json.Unmarshal(payload, &event); err != nil {
			return err
		}
		if event.Header.AppID != appID || event.Header.Type != "im.message.receive_v1" {
			return nil
		}
		if isStaleFeishuEvent(&event, time.Now()) {
			return nil
		}
		bots, err := app.groupSocketSettings("feishu")
		if err != nil {
			return err
		}
		bot := bots[appID]
		id := bot.routes[groupSocketRoute{event.Event.Message.ChatID, event.Event.Sender.ID.OpenID}]
		if id == 0 || bot.secret != secret {
			return nil
		}
		// Feishu Long Connection requires a WebSocket ACK within 3 seconds;
		// running the command & HTTP reply asynchronously prevents ACK timeouts
		// and repeated redelivery of old messages.
		evCopy := event
		inFlight.Go(func() {
			if err := app.handleFeishuSocketEvent(ctx, id, appID, &evCopy); err != nil {
				log.Printf("飞书指令处理失败（项目 %d，消息 %s）：%v", id, evCopy.Event.Message.ID, err)
			}
		})
		return nil
	}
	delay := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := runFeishuSocket(ctx, appID, secret, handle)
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > time.Minute {
			delay = time.Second
		}
		// The transport returns only sanitized errors without signed URLs or secrets.
		log.Printf("飞书机器人长连接中断，将在 %s 后重试（%v）", delay, err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		delay = min(delay*2, 30*time.Second)
	}
}
