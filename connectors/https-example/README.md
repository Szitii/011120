# 用自己的 HTTPS 服务接家机：完整示例

App 里「连接外部 HTTPS 服务」的意思是：你聊天时，011120 把聊天记录发到你给的网址，你的服务想好怎么说，再把话还回来。人设、记忆、用什么模型，都由你的服务决定。

这个文件夹就是一个能直接用的服务，只要 Node.js 24，不用装别的东西。适合会管服务器的人。不想管服务器的话，请用 App 里的其他接入方式，或者用旁边的 `openclaw` 连接器：它不需要公网地址。

## 1. 先在本机跑起来

```
COMPANION_TOKEN=换成你自己的一长串字母和数字 node server.mjs
```

这一串就是「访问密钥（Bearer Token）」，等于这个服务的门锁，16 位以上，不要用别处的密码。可以用 `openssl rand -hex 24` 生成一个。

另开一个终端试一下：

```
curl http://127.0.0.1:8080/v1/chat/completions \
  -H "Authorization: Bearer 你的Token" -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"你好"}]}'
```

看到 `收到：你好` 就对了。没有接模型时，它只会重复你的话。

## 2. 换成你的 TA

把 `persona.md` 改成 TA 的人设和你想让 TA 记得的事，再告诉它用哪个模型。只要是兼容 OpenAI `/chat/completions` 的都行，包括在自己电脑上跑的：

```
MODEL_URL=http://127.0.0.1:11434/v1 MODEL_NAME=模型名 COMPANION_TOKEN=... node server.mjs
```

模型要密钥的话再加 `MODEL_KEY=...`。想自己写怎么回答，改 `answer.mjs` 里的 `answer` 函数，它拿到整段聊天，返回一段文字。`server.mjs` 不用动。

## 3. 让平台能找到它

平台只连公网的 `https://` 地址，端口必须是 443，地址里不能带 `?` 后面的参数，也不会跟着跳转走。这个示例只在本机监听，前面要有一个负责 HTTPS 的程序，两种常见做法：

- 有服务器和域名：用 [Caddy](https://caddyserver.com)，配置文件只要三行，证书它自己办：

  ```
  你的域名 {
    reverse_proxy 127.0.0.1:8080
  }
  ```

- 只是想试一试：用内网穿透工具，例如 `cloudflared tunnel --url http://127.0.0.1:8080`，它会给你一个临时的 https 地址。关掉就失效，下次地址会变。

## 4. 在 App 里填

「连接外部 HTTPS 服务」里：

- 完整接口地址：`https://你的域名/v1/chat/completions`，**要写到最后**，只写到 `/v1` 会连不上。
- 访问密钥（Bearer Token）：第 1 步那一串。

保存时平台会发一句“你好”试连，15 秒内要有回答。

## 平台会发来什么，要还什么

平台发来（`POST`，带着 `Authorization: Bearer 你的Token`）：

```json
{
  "messages": [
    { "role": "system", "content": "你在 011120 的小家里，以「小满」的身份和主人聊天。……" },
    { "role": "user", "content": "[12月19日 周六 21:05] 晚安" },
    { "role": "assistant", "content": "晚安呀" },
    { "role": "user", "content": "[12月20日 周日 08:10，隔了 11 小时] 早" }
  ],
  "max_tokens": 2000,
  "stream": false
}
```

- 最近 30 条聊天，从早到晚。第一条 `system` 是平台的几条规则（现在几点、怎么设提醒、认真问是不是 AI 时说实话这些），请交给你的模型。App 里填了模型名的话，还会有 `model`。
- 打开了自动日记或自动发动态的话，写日记、写动态时也会用同样的格式来问，只有一条 `system` 和一条 `user`。

你要还（HTTP 200）：

```json
{ "choices": [{ "message": { "role": "assistant", "content": "早\n昨晚睡得好吗" }, "finish_reason": "stop" }] }
```

- 一次还完整的回答，不能是流式的。90 秒内要还，整个回答不超过 512 KB。
- 一行是一条消息，最多 12 条。
- 一个产品如果用的不是这种格式，就不能把它的地址直接填进 App，但可以在 `answer.mjs` 里调用它，把它的回答变成文字返回。

## 连不上的时候

| App 里说 | 多半是 |
|---|---|
| Key 或令牌已失效 | 服务返回了 401 或 403：两边的 Token 不一样 |
| 找不到配置的模型或地址 | 返回了 404：地址没有写到 `/v1/chat/completions` |
| 暂时连不上 | 服务没开、证书有问题、超时，或者服务自己出错（500 以上） |
| 返回了无法识别的回复 | 返回的不是上面那种格式 |
| 当前服务地址无法使用 | 不是 https、端口不是 443，或者域名指向了内网地址 |

## 怎么知道来的是平台

看 Token。它只存在你的服务和平台里（平台加密保存，App 里也只显示最后 4 位），每次请求都带着，走的是 HTTPS。请求没有另外的签名：用同一个 Token 再签一次名，并不会多证明什么。怀疑泄露了，就换一个 Token，两边都改。
