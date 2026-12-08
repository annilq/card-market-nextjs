# 门店站点化设计（多门店 / 按店价格 / 按店公告 / 路径寻址）

> 状态：设计定稿，尚未实现。
> 相关：`GLOSSARY.md`（店铺卡牌配置、默认价、本店不卖、买取标记、门店站点、默认店、门店段）、`docs/adr/0001-shop-as-isolation.md`。
> 本文回答三件事：**数据怎么隔离**、**访问用路径还是子域名**、**读路径与实现如何落地**。

---

## 1. 结论速览

| 决策 | 结论 |
|---|---|
| 隔离单元 | **门店（shop）本身**，不引入独立「租户」集合 |
| 访问方式 | **路径为主**：`/[shop?]/…`，默认店不带门店段；子域名作为将来可选入口 |
| 语言 | **不进 URL**；由站点默认语言决定（后台可配，用户不可切） |
| 卡牌目录 | **全局共享**（有哪些卡、图片、描述、分类、IP/系列/稀有度） |
| 价格 | **默认价在卡上 + 每店覆盖在 `shop-cards`**；三态：默认 / 覆盖 / 不卖 |
| 买取三标记 | **按店**，迁入 `shop-cards` |
| 公告 | 按店，`shop` 关联**可留空 = 全店通发** |
| 站点设置 / banner / 信息页 | 按店 |
| 后台编辑 | 先做独立 `shop-cards` 列表（按店筛选）；后续可补卡牌页内嵌 |
| 缓存 | 共享内容用全局 tag；价格/公告用带门店 id 的 tag |

---

## 2. 数据怎么隔离

### 2.1 共享 vs 按店矩阵

| 数据 | 归属 | 说明 |
|---|---|---|
| 卡牌目录（有哪些卡、code、rarity、cardStatus、描述） | 全局 | 一张卡是实体库存，各店共享 |
| 卡牌图片 | 全局 | 同一张卡各店用同一组图 |
| 分类（IP / 系列 / 子系列 / 稀有度 / 卡牌状态） | 全局 | 维度 |
| 卡牌**默认价** | 全局（在卡上） | 新卡一秒上架、所有店默认可见 |
| 卡牌**每店价** | 按店 | `shop-cards.price` |
| **本店不卖** | 按店 | `shop-cards.hidden` |
| **买取三标记** | 按店 | `shop-cards.isHighValue / isNoDeduction / stopBuyback` |
| 公告 | 按店（可全店通发） | `announcements.shop`（可空 = 通发） |
| 站点设置（站点名/logo/简介/X 等） | 按店 | 由全局 `site-settings` 改为按店持有，或新增每店设置 |
| banner | 按店 | `banners.shop` |
| 信息页 | 按店 | `info-pages.shop`（运营信息等可能按店不同） |
| 门店地址 / 营业时间 / 坐标 | 门店自身 | 就是 `shops` 自己的字段 |

> 判断原则（写进 GLOSSARY）：**主键是「门店 + 卡牌」这一对的，进 `shop-cards`；只是「门店自身」的，进 `shops`。**

### 2.2 `shops` 增加两个字段

- `slug`：门店段，必填、唯一、只允许小写字母/数字/连字符。直接进 URL，必须约束。
- `isDefault`：全局恰好一个为 true。`beforeChange` 钩子保证：勾选新默认店时自动取消旧的。
- 迁移时现有门店给临时 slug（如 `shop-<id>`），运营再改成可读的。

### 2.3 新增集合：`shop-cards`（店铺卡牌配置表）

一条记录 = 「这张卡在这家店卖成什么样」。主键语义 `(shop, card)`。

| 字段 | 类型 | 说明 |
|---|---|---|
| `shop` | relationship → `shops`，必填 | 门店 |
| `card` | relationship → `cards`，必填 | 卡牌 |
| `price` | number，可空 | 本店覆盖价；空 = 继承默认价 |
| `hidden` | checkbox，默认 false | 本店不卖（显式下架） |
| `isHighValue` | checkbox | 本店高价买取 |
| `isNoDeduction` | checkbox | 本店不减额买取 |
| `stopBuyback` | checkbox | 本店停止买取（价格可空，前台显示「停止买取」） |

约束与索引：
- **唯一复合索引 `(shop, card)`** —— 防重复，也是「取本店这批卡的配置」的主索引。
- **复合索引 `(shop, price)`** —— 支撑本店按价排序 / 区间筛选 / 正确分页。
- 买取三标记互斥，沿用现有 `beforeValidate` 校验。
- `cards.price` 原地改语义为**默认价**（字段名保留，减少前台改动与索引重建）；`hidden` 与本店价构成三态：无记录=继承默认 / 有记录有价=覆盖 / `hidden=true`=不卖。

### 2.4 公告：`announcements.shop`（可空）

- 留空 = 全店通发，所有门店站点都显示。
- 选了某店 = 只在该店显示。
- 前台查询 = 「`shop = 当前店 OR shop IS NULL`」，其余发布/定时/置顶逻辑不变。

---

## 3. 访问用路径还是子域名

**路径为主**，理由（也写进了 ADR）：
1. 不需要逐店 DNS 与泛域名证书；Caddy / Vercel 保持零配置。
2. 与现有部署（`site-url.ts` 从请求 host 推 origin）天然相容。
3. 与既有 `/cards` 等地址、sitemap、SEO 兼容性最好。
4. 子域名要泛域名证书 + Vercel 逐租户自定义域名，运维成本高且难回退——作为将来可选入口，内部 rewrite 到同一套路由即可。

### 3.1 URL 形状（最终）

```
默认店 + 任意路径：   koduckya.jp/cards
非默认店 + 任意路径： koduckya.jp/shop1/cards
根：                 koduckya.jp/            → 默认店首页
```

- 门店段在最前，**默认店省略**（与既有 `/cards` 完全兼容）。
- **语言不出现在路径里**：语言由「站点默认语言」决定（后台可配，用户不可切，`<html lang>` 取它）。
- 历史 `/zh/cards`、`/en/cards` 等语言前缀地址 → **301** 到对应默认语言 / 默认店路径，避免外链失效。

### 3.2 middleware 如何区分「门店段」和「普通路径」

第一段可能是门店段、也可能是 `cards`/`shops` 这类功能路径。区分方式：
- 维护一份**门店 slug 缓存集合**（`shops` 变动时失效）。
- 第一段命中门店 slug → 视为门店段，解析出 `shopId`，其余段交给 `[shop]` 路由。
- 未命中 → 视为默认店下的普通路径（如 `/cards`）。
- 静态资源（含扩展名）、`/admin`、`/api`、`/media` 等照旧跳过。

> 因为「第一段是不是门店」不再是纯正则判断，middleware 需要读一次门店 slug 集合（带缓存），这是与旧版 middleware 最大的实现差异。

---

## 4. 读路径（你问的「请求流程」）

访问 `koduckya.jp/shop1/cards` 时：

```
① 解析门店（轻、可缓存）
   middleware: 第一段 shop1 命中门店 slug 缓存 → 得到 shopId
   页面布局: React cache() 的 getCurrentShop() 提供 { id, slug, isDefault, defaultLocale }

② 取卡牌 + 本店价格（一条 JOIN，非 N+1）
   SELECT cards.*,
          COALESCE(sc.price, cards.price) AS effective_price,
          sc.isHighValue, sc.isNoDeduction, sc.stopBuyback
   FROM cards
   LEFT JOIN shop-cards sc ON sc.card = cards.id AND sc.shop = :shopId
   WHERE (sc.hidden IS NULL OR sc.hidden = false)      -- 本店不卖的排除
     AND <原有筛选条件>
     AND cards.status = 'published'
   ORDER BY ... （选店时价格排序走 (shop, price) 索引）
   LIMIT/OFFSET

③ 取公告（一条）
   WHERE (announcements.shop = :shopId OR announcements.shop IS NULL)
     AND <发布/定时条件>
```

**一次页面渲染约 3 条查询**（门店可缓存 + 卡牌 JOIN + 公告），与今天单店版同量级。没有 N+1；关系库的 JOIN 就是为这种「按关联覆盖」而生的。

### 4.1 `data.ts` 入口改造

- 每个取数函数显式加 `shopId` 参数：`getCards({ shopId, ...query })`、`getAnnouncements(shopId)`、`getHomeCards(shopId)` 等。
- `shopId` 进 `where`（拼进 JOIN 条件），也进 `unstable_cache` 的缓存 key（参数天然入 key）。
- 页面代码只喊「拿本店的卡」，不关心 JOIN 细节——复杂度收在数据层。

### 4.2 缓存与失效（tag 粒度）

- **全局 tag**：`cards`（卡内容/图片/描述变更 → 所有店失效，因为内容共享）、`facets`、`shops`。
- **按店 tag**：`shopcards:<shopId>`（该店改价/下架/买取标记）、`announcements:<shopId>`、`banners:<shopId>`。
- 写入时：改 `shop-cards` 只失效 `shopcards:<该店>` + 全局 `cards` 的派生（如需）；改卡内容失效全局 `cards`。
- 效果：**A 店改价，B 店缓存不动**，同时内容改动仍然即时。

---

## 5. 后台动线

- 先做 **独立 `shop-cards` 列表**：顶部按门店筛选，逐行编辑价/下架/买取标记。Payload 原生列表 + 筛选，零额外开发成本。
- `shops` 表单加 `slug`、`isDefault`；`isDefault` 用钩子保证唯一。
- 公告、banner、信息页、站点设置加「门店」关联（公告可空=通发）。
- 后续若运营嫌跳页，再补「卡牌详情页内嵌各店配置」视图（不影响存储）。

---

## 6. 数据迁移步骤

1. `shops` 加 `slug`（唯一）、`isDefault`；为现有门店回填临时 slug，指定一家为默认店。
2. `cards.price` 含义改为默认价（字段名不变），无需搬值。
3. 建 `shop-cards` 集合与索引 `(shop, card)`、`(shop, price)`。
4. 为「每张卡 × 已存在的店」生成**价格为空的占位行**（不用猜各店想卖多少；未填即继承默认价）。也可按需只为默认店生成行、其余留空。
5. 公告加 `shop`（历史公告 `shop` 留空 = 全店通发，行为不变）。
6. 买取三标记：从 `cards` 迁到 `shop-cards`（现有值复制到每个店的对应行），首页高价栏目改为「当前店的高价卡」。
7. 后台与前台读路径切到 `shopId`；加历史 `/zh`、`/en` 的 301。
8. 按 `AGENTS.md` 本地验证：`npm run typecheck`、`npx payload generate:importmap`、真实浏览器点一遍后台与前台各关键页。

---

## 7. 明确「不做」的事

- 不引入独立「租户」集合；门店即隔离单元。
- 不做「不选门店、跨店比价」的聚合价格页——任何显示价格的页面都必须绑定门店。
- 子域名寻址本期不做（仅保留将来叠加的可能）。
- 后台按店 RBAC（员工只能管自己店）本期不做，后台仍全局。

---

## 8. 需要你后续拍板的小尾巴

- 站点设置：是「一个全局 `site-settings` 按店存多份」，还是「每店一份独立设置」——实现时定，不影响数据模型。
- 信息页是否真的每店不同（若全公司统一，可留全局）。
- 买取三标记若业务上其实是「全公司统一的品类判断」，可回退为全局（ADR 已记录为按店）。
