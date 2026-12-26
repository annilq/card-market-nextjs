# 主项目外部行情与卡牌匹配实现说明

这份文档记录当前代码的实际实现，覆盖已提交的功能和工作区中尚未提交的属性指纹与匹配确认功能。需求背景见 [外部行情与店铺参考价规格](specs/2026-12-18-external-market-reference-price.md)，架构边界见 [ADR-0002](adr/0002-external-market-collector.md) 与 [ADR-0003](adr/0003-official-x-api-evaluation.md)。采集端实现见独立项目 `card-market-collector-nextjs/docs/implementation.md`。

## 边界

主项目只接收清洗后的行情观测，不抓取、不解析、不保存原帖全文与第三方图片。观测上只保留原推文或原页面链接。两端通过两个 Bearer token 接口通信，令牌分别配置在双方的 `.env` 中。

参考价只是建议。系统不会自动改写 `cards.price` 或买取标记，审核人在后台确认后才写入。

## 代码入口

| 能力 | 入口文件 |
| --- | --- |
| 数据模型 | `src/collections/MarketSources.ts`、`src/collections/MarketObservations.ts`、`src/collections/PriceReferences.ts`、`src/collections/Cards.ts` |
| 数据库迁移 | `src/migrations/20261220_000000_card_image_fingerprints.ts`、`20261220_120000_market_observations.ts`、`20261220_150000_price_references.ts`、`20261221_000000_image_upload_source_kind.ts`、`20261224_000000_card_attribute_fingerprints.ts` |
| 行情同步 | `src/app/api/market-observations/sync/route.ts`、`src/lib/market-sync.ts` |
| 视觉指纹 | `src/lib/card-image-fingerprint.ts`、`card-fingerprints-server.ts`、`card-fingerprint-hook.ts`、`scripts/fingerprint-cards.ts` |
| 属性指纹与字典 | `src/lib/card-attribute-fingerprint.ts`、`card-attribute-dictionary.ts`、`card-attribute-dictionary.json`、`card-attribute-fingerprint-store.ts`、`card-confirmed-fingerprints.ts` |
| 匹配引擎 | `src/lib/card-match.ts`、`card-match-library.ts`、`card-match-auth.ts`、`src/app/api/card-match/route.ts`、`src/app/api/card-match/confirm/route.ts` |
| 定价与审核 | `src/lib/price-reference.ts`、`market-pricing.ts`、`src/app/api/market-admin/price-references/[id]/apply/route.ts` |
| 后台页面 | `src/components/admin/market/`、`src/components/admin/CardMarketCell.tsx`、`FingerprintCell.tsx`、`src/lib/card-market-summary.ts` |
| 挂接接口 | `src/app/api/market-admin/observations/[id]/link/route.ts` |

三个新集合挂在后台「行情」分组下，并加入 `src/access/roles.ts` 的角色权限矩阵，通过 `moduleRead` 与 `roleAction` 控制读写。

## 数据模型

`market-sources` 用 `sourceKey` 做唯一键，记录 `name`、`sourceType`（`market` 大店 / `local` 名古屋当地）、`kind`（`x-account`、`x-post`、`web-list`、`web-page`、`image-upload`）、`target`、`region`、`enabled` 与备注。

`market-observations` 用 `idempotencyKey` 做唯一键，保存 `source` 关联、`sourceType`、`sourceUrl`、`publishedAt`、`imageIndex`、`cardIndex`、全部清洗后属性、价格与 `priceType`（`buyback` / `sale` / `unknown`）、`evidence`、`confidence`、`attributeStatus`、可选 `sourceFingerprint`，以及 `card` 关联、`cardLinkSource`（`none` / `auto` / `manual`）、`matchDecision`（`auto_match` / `needs_review` / `no_match` / `error`）、`matchScore`、`matchMargin`、`matchCandidates`、`matchedAt` 与 `syncedAt`。

`MarketObservations.ts` 的 `beforeChange` hook 保护人工挂接结果。当 `req.context.marketSync === true` 时直接放行，保留同步写入的 `cardLinkSource`。其他情况下只要 `data.card` 与原值不同，就把 `cardLinkSource` 设为 `manual` 或 `none`。

`price-references` 按 `card + date + priceType` 唯一，date 是 JST 日历日 `YYYY-MM-DD`。字段包括市场价与当地价及各自条数、参考价、建议买取标记（`high_value` / `no_deduction`）、命中规则（`R1`、`R2`、`R3_R4`、`R5`、`R6`）、波动率与等级（`normal` / `large`）、上一参考价、是否需要确认、状态（`pending` / `approved` / `ignored`）、审核人与审核时间，以及写入前后卡牌价格和买取标记。

`cards` 增加隐藏只读的 `image_fingerprints` JSON 列，由迁移 `20261220_000000_card_image_fingerprints.ts` 建立，并由 `beforeChange: [refreshCardFingerprints]` 维护。后台另加两个只读展示字段：`fingerprintStatus` 显示指纹覆盖情况，`marketSummary` 显示各价格类型的最新市场价与当地价，点击可进入卡牌行情页。

`card_attribute_fingerprints` 是不属于 Payload 集合的普通表，由 `20261224_000000_card_attribute_fingerprints.ts` 建立，通过 `payload.db.pool` 直接读写。列包括 `marker_key`、`marker_text`、`source`、`attribute_key`、`attribute_value`、`attribute_fingerprint_key` 与时间戳，唯一索引是 `(marker_key, attribute_key, attribute_value)`。

迁移全部按顺序注册在 `src/migrations/index.ts`，`payload.config.ts` 使用 `prodMigrations: migrations` 且关闭 `push`，所以模型改动必须走迁移文件，不依赖 dev 自动建表。

## 行情同步接口

`POST /api/market-observations/sync` 用 `Authorization: Bearer $MARKET_SYNC_TOKEN` 鉴权，按长度检查后调用 `timingSafeEqual`。未配置令牌返回 503，令牌不对返回 401。请求体经 `parseMarketSyncRequest` 校验，一次最多 200 条，批次内 `idempotencyKey` 不可重复。`sourceUrl` 上限 2000 字符，键值上限 300 字符，文本上限 4000 字符，价格必须是正整数且不超过 1,000,000,000。`fingerprint` 必须带 `version: 'cfp-v1'` 并通过 `isCardImageFingerprint` 校验。

`attributes.priceType` 缺省为 `buyback`。采集端新代码不传这个字段，因此新同步的观测默认按买取价参与定价；旧采集端仍可显式传 `sale` 或 `unknown`。

`syncMarketObservations` 的执行顺序是先按 `sourceKey` upsert `market-sources`，再按本批 `idempotencyKey` 一次性查出已有观测建立映射，然后逐条匹配并写入。人工挂接优先级最高，其次是 `auto_match` 的结果，其余保持 `cardLinkSource: 'none'`。写入时传 `context: { marketSync: true }`。响应返回 `source` 与逐条 `{ idempotencyKey, status, observationId, cardId, cardLinkSource, matchDecision, matchScore, topCardName }`。

同步结束时，只要本批改动了任何卡牌关联，就调用 `computePriceReferencesForCards` 重算受影响卡牌的参考价。重算失败只记录 `[market-sync] 参考价重算失败:`，不影响同步结果。

## 视觉指纹体系

`CARD_FINGERPRINT_VERSION` 为 `cfp-v1`。`createCardImageFingerprint` 用 `sharp` 把卡图规范到 50×70，旋转并压白底去透明通道，输出 48 个数字的 4×4 调色板，以及三个 64 位十六进制哈希：`fullPHash`、`artPHash`、`artDHash`。插画区域取 `(left 5, top 7, width 40, height 56)`，感知识别用 32×32 缩放配 8×8 DCT 和中位数阈值，差分识别用 9×8 缩放。`compareCardImageFingerprints` 按归一化汉明距离计算三个哈希相似度，调色板按平均通道差计算，总分为 `0.35 * artPHash + 0.25 * artDHash + 0.15 * fullPHash + 0.25 * color`。

服务端指纹生成在 `card-fingerprints-server.ts`。`createMediaBytesReader` 优先读本地 `media/` 目录，找不到时尝试去掉 `-N` 尺寸后缀的文件名，再回退到 S3 兼容存储。`computeFingerprintForMedia` 先直接算指纹，遇到 JXL 时调用外部 `djxl` 解码成 PNG 再算，默认路径由 `JXL_DECODER_PATH` 指定，超时 60 秒。

`refreshCardFingerprints` 挂在 `Cards.beforeChange`，只算缺失的 `mediaId`，失败只记日志不阻断保存。`scripts/fingerprint-cards.ts`（`npm run fingerprints`）直连 pg pool 批量补算，支持 `FINGERPRINT_FORCE`、`FINGERPRINT_CONCURRENCY`（默认 4，范围 1 到 16）与 `FINGERPRINT_BATCH_SIZE`（默认 100，范围 1 到 500）。两者都会保留 `source: 'confirmed'` 的指纹条目，不被媒体重算覆盖。

`card-confirmed-fingerprints.ts` 提供 `addConfirmedCardFingerprint`、`removeConfirmedCardFingerprint` 与 `fingerprintsEqual`，比较版本、三个哈希和完整调色板。已确认指纹只属于一张卡牌，确认到新卡牌时会先从其他卡牌移除。

## 属性指纹与确认绑定

属性字典 `card-attribute-dictionary.json` 版本为 1，来源为本地 `ips`、`series`、`sub_series`、`rarities`、`card_statuses` 表，维度规模分别是 IP 3、系列 18、子系列 338、罕贵度 24、卡牌状态 3。`normalizeAttributeText` 做 NFKC、转小写、去空白与标点。`resolveAttributeMarkerValue` 先查规范化索引，再做卡牌状态语义归类（`psa`、`unopened`、`raw`、`pack`）和 promo 罕贵度回退，拒绝空文本和纯价格文本。`1ED` 这类版本标记不进入字典。

`afp-v1` 是卡牌库属性指纹，对 `dimension + 规范化值` 取 sha256 前 20 位十六进制。`mfp-v1` 是采集端贴图的标识指纹，由 `source`（`condition`、`series`、`rarity`、`ip`、`subSeries`）、维度、规范值与文本组成。`attributeMarkersFromLabelTexts` 按换行与常见分隔符拆分标签文本，过滤价格与未解析项，按键去重。

确认匹配时，主项目把 `mfp-v1` 标识映射到目标卡牌当前的 `ip`、`series`、`subSeries`、`rarity`、`cardStatus` 属性指纹，存进全局表 `card_attribute_fingerprints`。一条标识可以对应多个属性值，映射不绑定单张卡牌。匹配时 `buildConfirmedMarkerAttributeMap` 读取这些要求，候选卡牌必须满足确认映射才保留；`cardStatus` 允许语义回退，例如确认过「未開封 → プロモ未開封」时不会排除同属未开封类别的「未開封ボックス」。

## 匹配引擎

`GET /api/card-match` 与 `POST /api/card-match`、`POST /api/card-match/confirm` 共用 `authorizeCardMatchRequest`，令牌是 `CARD_MATCH_TOKEN`。GET 返回算法版本、默认参数、卡牌总数与有指纹卡牌数。

`parseCardMatchRequest` 接受 1 到 100 条 `items`，每条包含可为 null 的 `cfp-v1` 指纹、`attributes` 对象和最多 20 个 `attributeMarkers`。`tuning` 支持五个可调参数，要求都在 0 到 1 之间，自动匹配视觉阈值不低于候选视觉阈值，视觉权重与价格权重之和大于 0。

默认参数为候选视觉阈值 0.78、自动匹配视觉阈值 0.9、自动匹配最小分差 0.04、视觉权重 0.9、价格权重 0.1，标记加分权重固定为 0.05。候选资格由视觉相似度是否达到候选阈值决定。总分按视觉权重与价格权重归一化后加权，若带属性标记再把标记匹配率以 0.05 权重并入。`buildPriceCheck` 计算两侧价格的较大值除以较小值，小于等于 1.5 记为 `close`，小于等于 3 记为 `moderate`，超过 3 记为 `far` 并提示可能是初版、复刻或不同版本。`far` 会阻断自动匹配。

编号相似度通过 `compareCardCode` 计算，同系列同编号给 0.98，跨系列同编号给 0.25，编号相同但系列未知给 0.8，其余按二元组 Dice 系数给低分。编号只作为排序与诊断信号，不硬拒绝高视觉相似候选。没有属性标记时，属性分数只作为展示字段，不参与总分；有标记时用于同分排序。自动匹配条件是价格检查不是 `far`、视觉相似度达到自动阈值、且第一名与第二名分差达到 `autoMargin`。结果返回前 5 个候选、分差与算法版本。

`matchCardAttributesAgainstLibrary` 目前刻意返回 `no_match`。没有卡面视觉指纹的草稿不再走纯属性匹配，避免误挂。

`POST /api/card-match/confirm` 接收 `cardId`、`cfp-v1` 指纹与可选 `attributeMarkers`。`confirmCardFingerprint` 先查目标卡牌，清理其他卡牌上的同一已确认指纹，写入确认的属性绑定，再把确认指纹追加到目标卡牌，最后失效匹配库缓存。找不到卡牌返回 404。

`card-match-library.ts` 用一条 SQL 关联 `cards`、IP、系列、子系列、罕贵度、卡牌状态以及每张卡的第一张图片，并读入确认属性绑定。结果缓存在 `globalThis`，默认 60 秒，可用 `CARD_MATCH_LIBRARY_TTL_MS` 覆盖。缓存失效由 `invalidateCardMatchLibraryCache` 按代际号触发。

## 参考价与审核设价

`price-reference.ts` 是纯函数模块。marketPrice 取大店观测价四舍五入后的平均值，localPrice 取当地观测价最高价，比较使用同一 `priceType`。规则按下列顺序命中。

| 规则 | 条件 | 参考价 | 建议买取标记 | 需显式确认 |
| --- | --- | --- | --- | --- |
| R3_R4 | 当地价高于市场价 | 当地价 | `high_value` | 否 |
| R2 | 当地价不高于市场价，且折价不超过 `r2MaxGap` | 当地价 | `no_deduction` | 否 |
| R1 | 当地价低于市场价超过 `r2MaxGap` | 市场价 | `high_value` | 是 |
| R5 | 只有市场价 | 市场价 | `high_value` | 否 |
| R6 | 只有当地价 | 当地价 | `high_value` | 否 |

`MARKET_R2_MAX_GAP` 默认 0.05，`MARKET_FLUCTUATION_THRESHOLD` 默认 0.2。`evaluateFluctuation` 按上一有效日期的参考价计算绝对涨跌幅，超过阈值记为 `large`。日期用 `marketDateKey` 转 JST 日历日，UTC 15:00 即进入次日。

`computePriceReferencesForCards` 按 `cardId + JST 日期 + priceType` 分组，日期依次取 `publishedAt`、`syncedAt`、`createdAt`。已 `approved` 或 `ignored` 的快照保留，不重算；无对应观测组的 `pending` 快照删除。命令入口是 `npm run market:references -- [--date YYYY-MM-DD] [--card ID] [--price-type buyback|sale|unknown]`。

`POST /api/market-admin/price-references/[id]/apply` 要求 `price-references` 更新权限，`approve` 还要求 `cards` 更新权限。`ignore` 只改状态与审核人。波动为 `large` 或 `requiresConfirmation` 为真时，必须带 `confirmLarge: true` 才允许写入。审核人可覆盖价格与买取标记，接口记录写入前后的价格和标记，更新 `cards.price`、`isHighValue`、`isNoDeduction`，并把 `stopBuyback` 置为 false。

`POST /api/market-admin/observations/[id]/link` 处理手工挂接与解绑，写入 `cardLinkSource: 'manual'` 或 `'none'`，并重算新旧卡牌的参考价。

## 后台界面

`src/payload.config.ts` 注册了两个自定义视图，`/admin/market` 是「每日行情管理」，`/admin/card-market` 是「卡牌行情」。`AdminNav.tsx` 在 `market-observations` 集合链接后插入「每日行情管理」入口。四个自定义组件已登记在 `src/app/(payload)/admin/importMap.js`。

`MarketView.tsx` 分「已入库」和「未入库」两个 Tab。已入库按日期、价格类型、状态筛选，展示参考价、命中规则、波动等级、审核记录、近 30 天趋势图与审核设价按钮。未入库按来源类型、价格类型、匹配结论、来源、发布时间与关键词筛选，展示前 5 个候选供人工挂接或搜索卡牌挂接。`TrendChart.tsx` 用内联 SVG 绘制市场价、当地价、参考价三条折线。

`CardMarketView.tsx` 展示单张卡牌按价格类型分组的最新快照、趋势图、参考价历史，以及市场价和当地价观测列表与原始链接。`MarketObservationActions.tsx` 与 `PriceReferenceActions.tsx` 是客户端交互组件。

`card-market-summary.ts` 在 `globalThis` 上缓存摘要，默认 20 秒，由定价计算、挂接接口与审核接口触发失效。

## 环境变量

| 变量 | 用途 | 缺省 |
| --- | --- | --- |
| `MARKET_SYNC_TOKEN` | 行情同步接口 Bearer 令牌，需与采集端 `KODUCKYA_SYNC_TOKEN` 一致 | 空时接口返回 503 |
| `CARD_MATCH_TOKEN` | 匹配与确认接口 Bearer 令牌，需与采集端 `KODUCKYA_MATCH_TOKEN` 一致 | 空时接口返回 503 |
| `MARKET_R2_MAX_GAP` | R2 允许的最大折价比例 | 0.05 |
| `MARKET_FLUCTUATION_THRESHOLD` | 大幅波动阈值 | 0.2 |
| `CARD_MATCH_LIBRARY_TTL_MS` | 匹配库缓存毫秒数 | 60000 |
| `SITE_URL` | 候选卡图相对地址解析的优先来源 | 回退请求 host |
| `JXL_DECODER_PATH` | JXL 解码命令 | `djxl` |
| `FINGERPRINT_FORCE` | 设为 `1`、`true` 或 `yes` 时全量重算指纹 | 关闭 |
| `FINGERPRINT_CONCURRENCY` | 指纹补算并发数 | 4 |
| `FINGERPRINT_BATCH_SIZE` | 指纹补算每批卡牌数 | 100 |

## 测试与验证命令

`npm test` 运行 `tests/*.test.ts`，共 5 个文件、42 条用例。`card-match.test.ts` 覆盖请求校验、视觉匹配、编号相似度、价格阻断、参数调优与图片地址解析；`card-match-attributes.test.ts` 覆盖字典归一化、标签标识、属性绑定存取与确认标记过滤；`card-match-confirm.test.ts` 覆盖确认请求校验、去重与召回；`market-sync.test.ts` 覆盖 `image-upload` 来源与默认 `buyback` 价格类型；`price-reference.test.ts` 覆盖 R1 到 R6、波动阈值、环境配置和 JST 日界。

`npm run typecheck` 做 TypeScript 检查。`npm run fingerprints` 补算卡牌视觉指纹，VPS 上对应 `fingerprints` 工具容器。改动 Payload 配置或自定义组件路径后需运行 `npx payload generate:importmap` 并核对 `src/app/(payload)/admin/importMap.js`。

## 与早期规格和 ADR 的差异

早期规格的 C6 补充说明写着「无匹配或未带指纹时走纯属性 + 价格匹配」，ADR-0002 也写着按卡名规范化为主匹配。当前代码以 `cfp-v1` 卡面视觉指纹为主，`matchCardAttributesAgainstLibrary` 直接返回 `no_match`，纯文本草稿不会自动归属卡牌。同步的 `priceType` 默认改为 `buyback`。历史规格保留作为决策记录，实现以本文为准。
