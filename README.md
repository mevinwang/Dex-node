<<<<<<< HEAD
# dex-node · 用 Node.js 读懂两条链上的 DEX 成交

把两个 Go 目录里的链上数据解析放在同一个 JavaScript 项目。只读 RPC，不用助记词、钱包、Docker 或数据库服务。使用 Node.js 24+，本机验证版本为 26.5.1。项目自带公开主网样本，先离线学，再换 RPC。

## 先跑起来

```bash
cd /Users/morty/Desktop/Dex/dex-node
# 本机已装好依赖。复制到新环境后先执行 npm ci
npm run demo
npm test
node src/cli.js demo --json > demo.ndjson
```

表格每行表示一次池内兑换，from/to 列是资产符号或地址前缀。完整地址在 JSON 的 trade.input.address 和 trade.output.address。同一笔路由交易可能产生多行。先看 [两笔真实成交的拆解](LEARN.md)。

## 接入节点

不配置也能试。要换节点，首次执行 `cp -n .env.example .env`，编辑 .env 中的 EVM_RPC 和 SOL_RPC，填完整 HTTP(S) 地址。已有的同名环境变量优先。请勿提交 .env。运行命令时在项目根目录。

```bash
node src/cli.js evm block --summary
node src/cli.js sol block --summary
node src/cli.js evm tx 0x3a8b1457b79fe655d87a97b1c0f747ad6569df2703cd8d0f719e16da507da894 --trades
node src/cli.js sol tx 5Ph9M1WVNLFieZcVvRkvh1YgmdCjyfF4gJPTEqcBggn5JxCQttoGKyWafM9p8rkoRuLhtpfn6MURpXCzZbcBe86V --trades
EVM_RPC=https://bsc-rpc.publicnode.com node src/cli.js evm block --summary
```

- tx 查一笔，block 后可加十进制高度或 slot，默认取 finalized。两者只打印。EVM 单笔回执和指定高度直接查询，不保证已最终确认。
- scan 才写 data/dex.sqlite。下例依次演示回放、续扫和持续采集。watch 用 Ctrl+C 结束。每个网络只开一个写入进程。
- 默认标准输出每行一个 JSON。--trades 只显示已还原双边数量的记录。--summary 只打印统计。两者都不改变入库内容。events 包含转账等，trades 是具有双边数量的记录，priced 表示已算汇率，errors 只统计 DecodeError，不包含未知协议或跳过的指令。

```bash
node src/cli.js evm scan 26694692 2 --summary
node src/cli.js sol scan 485093664 3 --summary
node src/cli.js evm scan resume 5 --summary
node src/cli.js sol scan latest watch --trades
```

有限次数到达 finalized 就结束。resume 默认从上次成功高度之后开始，无断点则从最新 finalized 开始。latest 或指定高度会重设该网络的断点，保留其他高度历史。Solana 通过 getBlocks 跳过无块 slot。每块在一个 SQLite 事务中替换同高度事件并更新断点。检测到续扫父块不一致时停止，需从分叉之前手动重扫到最新。没有后台自动修复重组或补齐任意历史空洞。

## 由成交生成 K 线

先扫上面的两个以太坊块。本机已留有样本。用 network、池、base 资产、周期秒数查已存成交，地址按库中原样填写。

```bash
node src/cli.js candles evm-1 0xe0554a476a092703abdb3ef35c80e0d76d32939f 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2 60
sqlite3 data/dex.sqlite "SELECT network,height,hash FROM cursor"
sqlite3 data/dex.sqlite "SELECT network,protocol,type,count(*) FROM events GROUP BY 1,2,3"
```

这里以 WETH 为 base，价格单位为 USDC/WETH。start 是 UTC Unix 秒，volume 是 base 数量之和。只汇总已采集的成交，不填空分钟。只有两个块时可能覆盖不足一分钟。接入新池先看 trade 里的完整地址。

## 已覆盖的范围

| 模块 | 支持内容 |
|---|---|
| EVM | V2 兼容 PairCreated、Swap、Mint、Burn、Sync。V3 兼容 PoolCreated、Swap、Mint、Burn、Flash。Pancake V3 扩展 Swap。ERC20 Transfer、Approval |
| Four.meme | 创建事件保留原文，买卖解出 token、account、price、amount、cost、fee 等原始字段。managerMatch 仅核对 Go 中的 BSC 地址。报价币及精度未确认，不混入 K 线 |
| Solana | Pump.fun、PumpSwap、Raydium AMM V4、CPMM、CLMM、LaunchLab 常见兑换，部分建池、迁移、流动性指令和 SPL Token、Token-2022 转账。具体指令及参数前缀见 src/idl.json 和 rayV4 |
| 存储 | SQLite blocks、events、cursor。网络按 EVM chainId 或 Solana genesis hash 区分。payload 是解析结果，非完整原始区块 |

### 使用边界

- 公共 RPC 有配额和历史窗口。请求超时 30 秒，临时失败最多尝试三次。403/429 可稍后 resume 或换节点。EVM 扫描需 finalized、eth_getLogs 和对应高度的 eth_call 及 Multicall3 合约。整批元数据请求失败时 scan 停止，tx/block 仍可显示原始数量。单个合约缺 decimals 时保留 raw。Solana 需支持 jsonParsed、getBlock、getBlocks 和相应交易版本，当前版本上限 1。串行轮询不能保证跟上 Solana 出块速度。
- EVM 协议标签按事件 ABI 匹配，任意合约都能发相同日志。factory 是池自报地址，未做可信工厂反查。价格是单次兑换比率，未做防操纵、跨池聚合、美元换算或交易者净收益核算。
- 目标是解析与学习。没有迁移课程中的私钥、下单、限价策略、Jito、持仓风控，也没有复制 Go 微服务、Kafka、Redis、MySQL 与推送系统。公开节点验证只覆盖样本，不能据此推断全网覆盖率。
=======
# Dex-node
>>>>>>> d9ca01692380dc122cdca1ceaf9edf0ac712b32d
