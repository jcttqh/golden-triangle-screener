# 底部金三角选股器

[打开手机与桌面版](https://jcttqh.github.io/golden-triangle-screener/) · [策略原文](https://mp.weixin.qq.com/s/voCJXFwpmOB6bBpjqX2GvA) · [查看构建记录](https://github.com/jcttqh/golden-triangle-screener/actions)

打开页面即可按最近一次成功发布的沪深 A 股收盘快照筛选。点击股票查看 K 线，点图表下方的指标逐项核对条件。点星标加入自选，在「我的自选」中管理分组与备注。导出会包含当前列表的所有分页。

## 浏览和筛选 ETF

首页默认显示 A 股。点击「ETF」或[直接打开 ETF 列表](https://jcttqh.github.io/golden-triangle-screener/?market=etf)，先看沪深两市全部上市 ETF，也可单独查看沪市或深市。ETF 价格显示到小数点后三位，点星标可与股票一起加入自选。

切换到筛选后，ETF 使用下方四项技术条件，忽略 ST 和流通股本限制。只有至少 250 根有效日线、且最后一根对应本次快照交易日的 ETF 才参与筛选。刚上市、历史不足或缺当日行情的品种仍可在全部列表中找到。

## 账户和自选

- 未登录时，星标、分组、备注和筛选参数保存在当前浏览器。旧版星标自动兼容，历史加入价格和日期未知时留空。清除站点数据会清除本机自选。
- 点击右上角人像，选择「使用 GitHub 登录」。登录只请求读取邮箱，不请求仓库权限。也可用邮箱和密码登录。当前使用 Supabase 默认发信服务，[注册验证和找回密码邮件仅能发给项目团队成员](https://supabase.com/docs/guides/auth/auth-smtp)。验证或重置链接请在发起请求的浏览器中打开。
- 账户数据和本机数据相互独立。可在账户中选择「导入本机自选或筛选参数」，合并时保留同代码的云端记录。只有主动勾选替换参数才会覆盖云端条件。本机原始记录仍保留，退出后重新显示。
- 登录后，添加、编辑、移除自选或点击「开始筛选」会同步到当前账户。其他设备登录、刷新或从后台返回后会读取云端（返回间隔超过 30 秒）。也可以在账户内点「重新同步」。如果网络中断或同一条自选已被另一设备修改，请先同步、核对，再决定是否重试。
- 「加入后涨跌」以加入时市场快照的收盘价为基准。导入的数据、历史复权变化或行情日期不同会影响对照，不代表交易收益。没有行情的自选仍保留，可在缺行情列表中管理。自选 CSV 包含分组、备注及参考价，分享前请检查。
- 网站保存登录状态。使用共用设备时请及时退出，并留意本机自选是否需要保留。

## 默认条件

| 条件 | 计算方法 |
| --- | --- |
| 多头排列 | 收盘均线 MA5 > MA10 > MA20，连续成立 1 至 3 个交易日 |
| 距高点跌幅 | （250 日最高价 − 收盘价）÷ 250 日最高价 ≥ 50% |
| 区间位置 | （收盘价 − 250 日最低价）÷（250 日最高价 − 250 日最低价 + 0.0001）< 35% |
| 放量 | 近 3 日中至少一天的量既高于前一日，也超过含当日在内的 5 日均量的 1.5 倍 |

四项同时满足才会入选。多头排列成立首日距上次未成立为 1 根日线，选择 1 天即可筛出当日刚形成的股票。排除 ST、限定流通股本均为可选。首屏按连续天数升序，相同天数优先展示非 ST、无历史跳变提示的股票，再按代码排序。

## 数据与局限

- A 股批量筛选和图表使用 [MarkWang2021/QlibData](https://github.com/MarkWang2021/QlibData) 的日线，保留数据提供方的[许可](QlibData-LICENSE.txt)。优先按东方财富同日估值表匹配股票名称和流通股本。若估值表不可用或日期不一致，回退到 QlibData 名单，股本未知的股票不能通过股本限制。
- ETF 清单按[上交所基金列表](https://www.sse.com.cn/assortment/fund/list/index.shtml)和[深交所所有基金列表](https://www.szse.cn/market/product/list/all/index.html)中的 ETF 类别合并，涵盖股票、债券、商品、货币、跨境等品种，不含 LOF、场外联接基金及仅在境外上市的 ETF。
- ETF 日线优先请求腾讯财经前复权数据。若腾讯只返回无复权事件标记的原始日线，核对代码后标注「腾讯财经（原始日线）」。请求失败或行情滞后时尝试东方财富前复权日线。若仅有旧行情，保留其真实日期。
- GitHub Actions 使用 `scripts/etf-seed.json.gz` 作为初始快照，后续读取 `.cache/etf.json.gz` 缓存。同一交易日复用已有日线。下一交易日先用腾讯批量快照核对前收盘价，匹配后追加一根日线。遇到数据断档或复权变化时重新获取该品种的历史日线。
- 每周一至周五北京时间 21 时 36 分计划执行 GitHub Actions。上游更新时间、排队和休市会影响数据日期，请看页面所示的实际交易日。工作流直接发布静态文件，不写回代码仓库。构建或校验失败时保留已发布版本。
- A 股仅处理沪深 00、30、60、68 开头的股票。缺当日有效行情或不足 250 根日线时跳过。看板上标注的数量是有效样本数。近 250 日主板单日收盘绝对涨跌超过 11%、创业板或科创板超过 21% 的记录标记为 !，需复核。它可能来自除权、数据异常或实际价格变化。
- 可按代码请求东方财富前复权日线做独立对照，无法读取时可改用腾讯。不同来源的复权、成交量精度和更新时点可能不同，网络或接口限制也可能造成单股复核暂不可用。复核不改变批量结果。
- 导入 CSV 或制表符分隔的日线表格时，首行可使用 `代码,名称,日期,开盘,收盘,最高,最低,成交量,流通股本(亿股)`。每只股票至少 250 行，代码保留六位，建议前复权，日期使用 YYYY-MM-DD。成交量默认按手。导入数据在本机处理，不会上传。登录后主动收藏的代码及其公开快照参考价会同步，整份导入数据仍只在本机处理。
- 仅供技术研究，结果不构成投资建议。历史价格和技术形态不能替代基本面与风险评估。

## 本地运行

需要 Node.js 22、Git 和一个静态文件服务器。首次运行先在项目目录外下载数据集。

```sh
npm ci --ignore-scripts
npm test
npm run build
git clone --depth=1 --filter=blob:none --sparse --no-tags https://github.com/MarkWang2021/QlibData.git ../QlibData
git -C ../QlibData sparse-checkout set qlib_data/cn_data
node build.mjs ../QlibData _site/data
python3 -m http.server 8672 --directory _site --bind 127.0.0.1
```

访问 http://127.0.0.1:8672/ 。后续可在数据目录执行 `git pull --ff-only` 再重新构建。


## 启用 Supabase

1. 新项目依次执行[创建自选和参数表](supabase/migrations/202612130001_watch.sql)、[允许 ETF 自选代码](supabase/migrations/20261213162435_watchlist_etf_codes.sql)两个迁移脚本。已执行第一个脚本的项目只需补跑第二个。第二个脚本仅扩展自选代码校验，保留原有自选和权限。两表启用行级安全，只有通过验证的用户能读写自己的行。删除认证用户会级联清理对应记录。测试在内存 PostgreSQL 中验证权限，使用模拟 HTTP 验证客户端同步。
2. 在 Supabase Authentication 的 URL Configuration 中将 Site URL 和 Redirect URLs 设为网站的完整 HTTPS 地址，包含结尾的 `/`。本项目使用 `https://jcttqh.github.io/golden-triangle-screener/`。
3. 保持邮箱验证开启。按照 [GitHub 登录说明](https://supabase.com/docs/guides/auth/social-sign-in/auth-github) 设置独立的 OAuth 应用，回调为该项目的 `https://<项目标识>.supabase.co/auth/v1/callback`。客户端密钥只填入 Supabase 的 GitHub 提供商设置。
4. 在 GitHub 仓库的 Actions Variables 中设置 `SUPABASE_URL` 和 `SUPABASE_PUBLISHABLE_KEY`，重新运行发布。构建只接受 `sb_publishable_` 开头的公开密钥。不要把数据库密码、服务端密钥或 OAuth 密钥放入仓库或网站。
5. 本地预览可在运行 `npm run build` 时提供同名环境变量。未配置两项时使用游客模式。要用本地地址测试回跳，须将测试地址加入对应测试项目的允许列表。

同一 GitHub Pages 域名下的不同路径共享浏览器存储。请仅在同一域名部署可信的站点，必要时为选股器使用独立域名。
