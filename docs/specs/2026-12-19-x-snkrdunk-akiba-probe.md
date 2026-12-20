# X 账号帖子探测记录：@snkrdunk_akiba

探测时间：2026-12-19 11:52（Asia/Shanghai）

## 结论

**能查到。** 账号存在，是「スニダントレカ秋葉原店【公式】」的官方认证账号；用匿名方式可以拿到最新帖子正文、时间、图片链接和互动数。当前环境直连 x.com 不通，走本机代理 + 无头 Chrome 可以读；更省事的是第三方 FxTwitter API（无需登录、JSON、可翻页）。

## 账号信息

- 显示名：スニダントレカ秋葉原店【公式】，已认证
- handle：@snkrdunk_akiba，user id：1663409245478604801
- 帖子：141,061；关注者：52,127；正在关注：9；加入：2023-05-30
- 简介含：スニダントレカ秋葉原店 / 千代田区 外神田 1-14-1 / 官网 store 页

## 各条取数路径的实际结果

| 方式 | 结果 |
|---|---|
| 直连 `https://x.com/snkrdunk_akiba`（无代理） | 连接超时 |
| `curl` + 本机代理访问 x.com（不带浏览器 JS） | HTTP 200，但只有「JavaScript is not available」的 15 KB 壳，无帖子 |
| 无头 Chrome（真实 Chrome UA）+ 本机代理 | 正常渲染：标题「スニダントレカ秋葉原店【公式】 (@snkrdunk_akiba) / X」，DOM 里有 5 个 `<article>` = 1 条置顶 + 4 条最新；滚到底不再加载；`?f=live` 同样只 5 条；`/media`、`/with_replies`、`/search` 都跳登录页 |
| 官方 X API 无凭据 | 401 Unauthorized（需凭据） |
| FxTwitter API：`GET https://api.fxtwitter.com/snkrdunk_akiba` | 200，用户资料 JSON（followers、tweets、description 等） |
| FxTwitter API：`GET https://api.fxtwitter.com/2/profile/snkrdunk_akiba/statuses?count=20` | 500；加 `&with_replies=1` 后 200，返回 20 条 + 翻页 cursor |
| FxTwitter API：带上页 `cursor=` 再请求一次 | 200，再返回 20 条（时间接续，翻页可用） |
| FxTwitter API：`GET https://api.fxtwitter.com/2/profile/snkrdunk_akiba/media?count=5` | 200，返回带图帖子 |
| FxTwitter API：`GET https://api.fxtwitter.com/snkrdunk_akiba/status/<id>` | 200，单帖详情（含 `created_at`、`media`、`author`） |
| Yahoo!リアルタイム検索 | 也能搜到该账号的帖子片段，可当旁证 |

> 注：FxTwitter 是第三方非官方镜像 API，不是 X 官方渠道；本次只是验证「查得到」，生产使用前还要考虑稳定性/速度限制。

## 返回的数据形状（可直接用）

`/2/profile/snkrdunk_akiba/statuses?...&with_replies=1` 的 `results[]` 每条有：
`id`、`url`、`text`（含换行的原文）、`raw_text`、`created_at`、`created_timestamp`、`author`、`replies`、`reposts`、`likes`、`views`、`lang`、`possibly_sensitive`、`media`（`all`/`photos`，每项 `type`、`url`、`width`、`height`）。
顶层的 `cursor.top` / `cursor.bottom` 可翻页。**不带 `with_replies=1` 目前 500，带上就 200。**

## 抓到的样本（第 1 页前几条，UTC）

- `2134134135245672816` — 2026-12-19 03:50:02 UTC（11:50 CST），3 张图，views 326。正文直接带价格：`ピカチュウ 400/SM-P ¥450,000`、`ピカチュウEX 094/087 ¥800,000`、`ピカチュウ090/XY-P ¥950,000`、`メガトウキョーの ピカチュウ ¥220,000`。→ **卡名 + 编号 + 价格在正文里**
- `2134134207685501179` — 03:50:20 UTC，1 张图。正文写「御三家 大募集！下記より画像ご覧ください！」，**没有数字价格**。→ **价格在图片里，需要看图**
- `2134134132787830882` — 03:50:02 UTC，1 张图。`モモ・ベリア・デビルークSP ¥130,000`。
- `2134133369571008612` — 03:47:00 UTC，「先ほどこちらの商品お買い上げいただきました」购入播报，**没有价格**。→ 不是所有帖子都是行情
- 置顶 `2133921729181548603` — 12/19 店铺公告（PSA 受理枚数），不是价格帖

第 1 页 20 条覆盖 03:10→03:50 UTC；第 2 页覆盖 02:20→03:10 UTC。**20 条都有媒体**，这个号发帖量很大（14.1 万条），翻页/去重（按 `id`）和增量游标是必须的。

## 数据清洗上已看到的坑

1. **价格写法不是普通数字**：正文是 Unicode keycap 数字，如 `¥4⃣5⃣0⃣,0⃣0⃣,0⃣0⃣0⃣`（= ¥450,000），要归一化；金额千分位是 `,`。
2. **图片承载价格**：有的帖只在图片里写明卡片与价格，正文只有「下記より画像ご覧ください」。图片 URL 可直接从 `media.all[].url` 拿（pbs.twimg.com，`name=orig`）；实测截图里三张 PSA 卡上可见标价。→ 要 `行情解析` 就绕不开图片 OCR/多模态。
3. **帖子类型杂**：買取情報（买取）、售卖/到店、已购播报、店铺公告都有；不是所有贴都能产出价格观测。可用 #スニダンポケカ買取情報 / #PSA10 / #WS 等标签先筛选。
4. **量**：141,061 帖、周更/日更极密（一小时几十条）；不能每次全量重抓，要 cursor 分页 + `id` 去重 + 时间游标。
5. **匿名网页只给一小截**：无头 Chrome 只能看到 4+1 条，滚不出下一页；要用 FxTwitter 的 v2 翻页才能多拿。

## 复现命令（本地代理在该环境为 127.0.0.1:7890）

```bash
curl -sS --proxy http://127.0.0.1:7890 -A 'Mozilla/5.0' \
  'https://api.fxtwitter.com/snkrdunk_akiba'

curl -sS --proxy http://127.0.0.1:7890 -A 'Mozilla/5.0' \
  'https://api.fxtwitter.com/2/profile/snkrdunk_akiba/statuses?count=20&with_replies=1'

# 无头 Chrome（真实 UA）读 x.com 个人页
'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' --headless=new \
  --proxy-server=http://127.0.0.1:7890 \
  --user-agent='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' \
  --user-data-dir=/tmp/chrome-x-profile-2 --virtual-time-budget=15000 --dump-dom \
  'https://x.com/snkrdunk_akiba'
```

截图：`docs/specs/2026-12-19-x-snkrdunk-akiba-probe.png`（无头 Chrome 拉到 @snkrdunk_akiba 个人页后滚到底的截屏；可见帖子及配图标价）。

参考：
- https://docs.fxtwitter.com/en/latest/api/user.html
- https://x.com/snkrdunk_akiba
- https://x.com/snkrdunk_akiba/status/2134134135245672816
