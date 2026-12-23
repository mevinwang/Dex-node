# dex-node · 从链上交易到 DEX 行情

这是一套只读的 Node.js 解析器，也是一份可以离线动手的教程。学完后，你应该能解释三个问题。

- 为什么同一笔交易可以有多条成交？怎样区分一次兑换、一次转账和用户最终得到的数量？
- 为什么 Uniswap V3 的负数表示池子付出，到了 V4 却要反过来读？
- 为什么解析到了 Swap，仍然可能算不出价格？

**建议路线**　先跑实验 1 → 对照两种链的数据结构 → 跟算 V4 和 Orca → 用 SQLite 复核一根 K 线。想对照旧 Go 代码时看 [源码导读与 V3、Pump.fun 练习](LEARN.md)。

## 实验 1 · 让一笔交易自己说明问题

使用 Node.js 24 或以上，验证版本为 26.5.1。只需 Node 和 npm，离线回放不依赖 RPC、私钥、Docker 或数据库服务。以下命令都从项目根目录执行。

```bash
cd /Users/morty/Desktop/Dex/dex-node
# 新环境首次安装时执行 npm ci，本机已安装
npm run demo
node src/cli.js demo OrcaWhirlpool --json
node src/cli.js demo UniswapV4 --json
npm test
```

性能对照、回归性质、Z3 模型和已知限制见 [验证记录](VERIFICATION.md)。更新已有工作区后执行一次 `npm ci` 安装测试依赖。

默认 demo 从 16 组主网样本得到 19 条兑换。表中 from/to 是资产符号或地址前缀。加 --json 可查看完整字段。试着比较 Orca 两行的 tx、index、pool。**同一个 tx 下出现了两个不同的池**，所以用交易哈希作为成交表唯一键会丢记录。表中每一行代表一步兑换，路由总成交量不能直接用各步的数量相加。

| 样本名，可接在 demo 后 | 先找哪个字段 | 成交量证据 |
|---|---|---|
| V2、V3 | 合约地址，token0 和 token1 | 四个进出量或两个带符号的池余额变化 |
| UniswapV4 | PoolManager 的 id | 调用方视角的 amount0、amount1 |
| Curve | soldId、boughtId | tokensSold、tokensBought |
| BalancerV2、BalancerV3 | Vault 日志中的 poolId 或 pool | tokenIn、tokenOut 和对应数量 |
| PumpFun、PumpSwap | bonding_curve 或 pool | 程序发出的成交事件 |
| RaydiumV4、RaydiumCPMM、RaydiumCLMM、LaunchLab | 池和交易账户 | 子调用中的代币转账 |
| OrcaWhirlpool | whirlpool、a_to_b | 用户账户与池金库的转账 |
| MeteoraDLMM、MeteoraDAMMv2、MeteoraDBC | lb_pair 或 pool | 输入输出账户与金库的转账 |

离线入口 [demo.js](src/demo.js) 从 [fixtures](fixtures/) 读取 EVM 日志及当时的元数据快照，或读取 Solana jsonParsed 交易。**金额由解析器重新计算**。在线还会查询资产地址和精度，因此离线成功不代表任意节点都能读到历史状态。

## 第 1 课 · 池子如何定价，解析器如何观察成交

假设一个无手续费的恒定乘积池持有 100 A 和 10,000 B，乘积为 1,000,000。存入 10 A 后，池中剩余 B 约为 1,000,000 ÷ 110 = 9,090.91，拿到约 909.09 B。交易前的储备比是 100 B/A，这笔成交的平均价却只有 90.91 B/A。交易量本身改变了池子里的资产比例。

| 定价机制 | 典型例子 | 对解析的影响 |
|---|---|---|
| 恒定乘积 | V2、Raydium CPMM | 储备比可辅助理解边际价，成交均价取实际流量 |
| 集中流动性 | V3、Orca、Raydium CLMM | 流动性分布在价格区间，交易会跨 tick，不能直接用池子总余额相除 |
| 分档流动性 | Meteora DLMM | 交易可跨多个 bin，单个活跃档价格无法代表整笔成交 |
| 稳定资产曲线、多资产或加权池 | Curve、Balancer | 先找本次交换的两个资产，同池可有多个报价组合 |
| 发行曲线 | Pump.fun、Meteora DBC | 关注实际支付量、曲线报价量与费用的差别 |

解析历史成交时直接读取执行证据。模拟下一笔交易的报价还需要流动性分布、费率、钩子等状态，本项目不做预报价。

```mermaid
flowchart TD
  A[区块或单笔交易] --> B{所在链}
  B -->|EVM| C[日志 topic0 和 ABI]
  B -->|Solana| D[程序地址和指令标识]
  C --> E[识别池和资产顺序]
  D --> F[按调用深度找事件或转账]
  E --> G[输入和输出的原始整数]
  F --> G
  G --> H{资产精度齐全}
  H -->|是| I[换算数量与汇率]
  H -->|否| J[保留原始记录]
  I --> K[scan 写入 SQLite]
  J --> K
  K --> L[固定 base 和 quote 后生成 K 线]
```

## 第 2 课 · EVM 同样叫 Swap，读法各不相同

从 [source.js](src/source.js) 看取数。查单笔用 eth_getTransactionReceipt，查整块用 eth_getLogs 按事件签名筛选。[evm.js](src/evm.js) 在启动时用 ethers 解析事件签名并计算静态字段位置。每条日志按 topic0 找布局，从 topics 和 data 读取定长字段。地址校验和由 ethers 生成，最多缓存 4096 项。签名相同只说明格式兼容，仿盘也能发同样的日志。

### 实验 2 · 只改观察视角，买卖方向就会反转

```bash
node src/cli.js demo V3 --json
node src/cli.js demo UniswapV4 --json
```

| 格式 | amount0 为负、amount1 为正时 | 代码如何处理 |
|---|---|---|
| V2 | 先按每种币计算 In − Out | 与 V3 一样看池子净流入 |
| V3、Pancake V3 | 池子给出 token0，交易者付 token1 | 正数是输入 |
| Uniswap V4 | 调用者付 currency0，拿到 currency1 | 负数绝对值是输入 |

打开 [V4 日志](fixtures/UniswapV4.json)，对照 [pools.js](src/pools.js) 的 special 和 enrichRows。

1. log.address 是共享的 PoolManager。topics[1] 才是 poolId。若把管理器地址当池地址，多个池的成交会混进同一根 K 线。
2. 从同批 Initialize、此前扫描入库的 Initialize 或 PositionManager.poolKeys 解析 PoolKey。后者用 poolId 的前 25 字节查询，随后按 currency0、currency1、fee、tickSpacing、hooks 的顺序 ABI 编码，计算 keccak256，比较完整 32 字节 ID。校验不通过就不填价格。
3. 样本的 currency0 为原生 ETH，地址为零，currency1 为 WLD。两者精度都是 18。amount0 为 −88349474591501732，amount1 为 512462359649783313429。输入 0.088349474591501732 ETH，输出 512.462359649783313429 WLD。
4. 输出除以输入得到 **5800.40076094664940546153 WLD/ETH**。这是池内的平均兑换率。钩子、额外费用和路由都可能改变用户钱包的最终差额。

### 实验 3 · 多资产池如何选币

```bash
node src/cli.js demo Curve --json
node src/cli.js demo BalancerV2 --json
node src/cli.js demo BalancerV3 --json
```

Curve 样本把编号 0 换成编号 1。[原始事件](fixtures/Curve.json) 没有直接给出代币地址。普通事件查 coins，底层资产事件查 underlying_coins，兼容 uint256 与 int128 索引。样本输入 0.003278440085 ETH，输出 0.003280920579131632 stETH。其他池的编号 0 不一定代表 ETH。

Balancer 从共享 Vault 发出日志。V2 取 bytes32 poolId，V3 取池地址。两者都直接给 tokenIn、tokenOut，跳过 token0/token1 查询。若一个池包含 A、B、C，统计 A/B 时要单独排除 A/C。

**检查点**　为什么还要 Multicall3？原始数量是整数。读取 decimals 后才有可比较的单位。batch 会合并相同请求，在该区块高度先查池和币地址、再查代币精度及符号。symbol 只供展示，标识资产要用网络和地址。

## 第 3 课 · Solana 如何跟踪路由里的每一次调用

从 [sol.js](src/sol.js) 的 parseSol 开始。交易失败直接跳过。外层指令和 meta.innerInstructions 按外层编号组成一组。CPI 指一个链上程序调用另一个程序。根据 stackHeight 只收集深一层的直接子调用，遇到同级或更浅层就结束本次匹配。

### 实验 4 · 跟踪 Orca 的两次兑换

```bash
node src/cli.js demo OrcaWhirlpool --json
node src/cli.js demo MeteoraDLMM --json
node --test --test-name-pattern='Orca|Meteora'
```

在 [Orca 样本](fixtures/OrcaWhirlpool.json) 里找 index 为 2 的内部指令组。输出索引 2.3 表示零起算的外层第 2 号指令下第 3 条内部调用，2.0 留给外层本身。2.6 是另一条调用。索引的小数点是字符串分隔符，不表示小数或嵌套深度。

1. programId 选择程序。把 data 从 Base58 还原为字节，根据前 8 字节选 [指令布局](src/idl.js)。这里是 Anchor 指令，Raydium AMM V4 等有不同编码。
2. 2.3 的 a_to_b 为 false，所以用户付 B、收 A。检查输入从用户 B 账户进入 B 金库，输出从 A 金库进入用户 A 账户。
3. 输入 319414712 ÷ 10⁶ = 319.414712 USDC，输出 5411827076 ÷ 10⁹ = 5.411827076 WSOL。other_amount_threshold 为 0，并不意味着到账为 0。
4. 2.6 属于另一个池。把第一跳的金库地址换错时，第一跳应该丢失成交信息，第二跳仍然可解析。对应测试在 [pools.test.js](test/pools.test.js)。

Meteora DLMM 从 lb_pair 识别池，核对 reserve_x 和 reserve_y。DAMM v2 和 DBC 使用不同的账户顺序，分别匹配 token_a/b_vault 和 base/quote_vault。程序名与指令名一起决定布局。多个程序都叫 swap2，单看名字会读错账户。子转账不能唯一配对时只记录指令，转账税代币还要区分转出量与最终净到账。

## 第 4 课 · 让价格和 K 线可复核

| 字段 | 阅读方式 |
|---|---|
| chain、chainId、height、tx、index | 链、网络、区块或 slot、交易及事件位置。SQLite 另用 network 隔离网络 |
| contract、pool、protocol、type | 发日志的合约或程序、逻辑池、解析格式、事件或指令名 |
| fields、accounts、event | 解码的参数、账户映射、可选的执行事件。指令中的 minimum 或 maximum 是约束 |
| trade.input/output.raw | 原始整数，保存成字符串避免超过 JavaScript 安全整数范围 |
| decimals、amount | 数量 = raw ÷ 10^decimals。缺精度时不假设 18 |
| outputPerInput | 双边数量均为正且精度齐全时，输出数量 ÷ 输入数量，直接舍入到最多 24 位有效数字。反向兑换要先统一方向 |

**练习**　同一池先用 2 A 换 6 B，再用 8 B 换 2 A。若 base 是 A，开盘、收盘和成交量各是多少？答案为 3 B/A、4 B/A、4 A。第二笔要用 8 ÷ 2。见 [amount.js](src/amount.js) 和 [candles.js](src/candles.js)。

### 实验 5 · 复现 V4 样本的 1 分钟 K 线

以下 scan 会把 evm-1 的续扫断点设到指定高度。已有长期采集任务时，可先跳过这一步或使用单独的项目副本。

```bash
node src/cli.js evm scan 26694789 1 --summary
node src/cli.js candles evm-1 0xe096be9b4c427682e5b5bcb63c30e2ffa59dbbc5e5fa49cf2a0fc505f9dedff1 0x0000000000000000000000000000000000000000 60
```

在空库中只扫这一块时，该池只有一条成交。应看到 count 为 1，volume 为 0.088349474591501732，四个价格均为 5800.40076094664940546153。若扫过同一分钟内其他区块，结果可能不同。

## 第 5 课 · 在线运行和排错

### 接入节点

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

有限次数到达 finalized 就结束。resume 默认从上次成功高度之后开始，无断点则从最新 finalized 开始。latest 或指定高度会重设该网络的断点，保留其他高度历史。Solana 每次用 getBlocks 查询最多 100 个已最终确认的 slot，按序处理返回的所有区块，跳过无块 slot，达到指定数量即停止。每块在一个 SQLite 事务中替换同高度事件并更新断点。检测到续扫父块不一致时停止，需从分叉之前手动重扫到最新。没有后台自动修复重组或补齐任意历史空洞。

### 查询其他池和断点

先扫 26694692 和 26694693 两个以太坊块。用 network、池、base 资产、周期秒数查已存成交，地址按库中原样填写。

```bash
node src/cli.js candles evm-1 0xe0554a476a092703abdb3ef35c80e0d76d32939f 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2 60
sqlite3 data/dex.sqlite "SELECT network,height,hash FROM cursor"
sqlite3 data/dex.sqlite "SELECT network,protocol,type,count(*) FROM events GROUP BY 1,2,3"
```

这里以 WETH 为 base，价格单位为 USDC/WETH。start 是 UTC Unix 秒，volume 是 base 数量之和。只汇总已采集的成交，不填空分钟。只有两个块时可能覆盖不足一分钟。接入新池先看 trade 里的完整地址。

### 协议范围与限制

| 模块 | 支持内容 |
|---|---|
| EVM | V2 兼容 PairCreated、Swap、Mint、Burn、Sync。V3 兼容 PoolCreated、Swap、Mint、Burn、Flash。Pancake V3 扩展 Swap。ERC20 Transfer、Approval |
| Uniswap V4 | Swap、Initialize、ModifyLiquidity。管理器白名单覆盖 Ethereum、Base、Arbitrum One、Optimism、BSC、Polygon。此次 V4 主网验证在 Ethereum |
| Curve、Balancer | Curve 常见 TokenExchange、TokenExchangeUnderlying、含 fee 和 packedPriceScale 的 Crypto 格式。Balancer V2/V3 Swap |
| Orca、Meteora | Whirlpool 单池 swap、swap_v2。DLMM 含 exact out、price impact 变体。DAMM v2、DBC 的 swap、swap2，DBC 额外识别 swap2_with_transfer_hook。仅解析静态参数前缀，未逐一验证所有变体 |
| Four.meme | 创建事件保留原文，买卖解出 token、account、price、amount、cost、fee 等原始字段。managerMatch 仅核对 Go 中的 BSC 地址。报价币及精度未确认，不混入 K 线 |
| Solana | Pump.fun、PumpSwap、Raydium AMM V4、CPMM、CLMM、LaunchLab 常见兑换，部分建池、迁移、流动性指令和 SPL Token、Token-2022 转账。具体指令及参数前缀见 src/idl.js 和 rayV4 |
| 存储 | SQLite blocks、events、cursor。网络按 EVM chainId 或 Solana genesis hash 区分。payload 是解析结果，非完整原始区块 |

### 使用边界

- 公共 RPC 有配额和历史窗口。请求超时 30 秒，临时失败最多尝试三次。403/429 可稍后 resume 或换节点。EVM 扫描需 finalized、eth_getLogs 和对应高度的 eth_call 及 Multicall3 合约。整批元数据请求失败时 scan 停止，tx/block 仍可显示原始数量。单个合约缺 decimals 时保留 raw。Solana 需支持 jsonParsed、getBlock、getBlocks 和相应交易版本，当前版本上限 1。串行轮询不能保证跟上 Solana 出块速度。
- EVM 协议标签按事件 ABI 匹配，任意合约都能发相同日志。factory 是池自报地址，未做可信工厂反查。价格是单次兑换比率，未做防操纵、跨池聚合、美元换算或交易者净收益核算。
- 目标是解析与学习。没有迁移课程中的私钥、下单、限价策略、Jito、持仓风控，也没有复制 Go 微服务、Kafka、Redis、MySQL 与推送系统。公开节点验证只覆盖样本，不能据此推断全网覆盖率。

### 用实测结果排错

| 现象 | 先查什么 |
|---|---|
| events 远大于 trades | 包含 ERC20、SPL 转账、建池和流动性事件。不要把每笔 Transfer 统计为 Swap |
| trades 大于 priced | 查看 trade 两侧的 address 和 decimals。V4 还要检查 poolKey。Ethereum 26694789 实测 20 条成交，19 条可计价，1 条 V4 缺可验证映射 |
| 没有 trade | 先看交易是否成功、程序与指令版本是否支持，再检查是否有直接子调用或事件。Solana slot 485092897 实测 71 条可计价成交，其中 Orca 5 条、Meteora 三种池共 13 条 |
| 旧数据库里没有新协议 | 更新代码不会自动修改历史块。明确起点和终点后用 scan 重扫，注意断点变化 |
| 同一池多条价格差距大 | 核对报价方向、地址精度、不同 quote、异常小额、手续费与池深度。错误数为 0 不表示无遗漏 |

## 继续开发 · 添加下一种池

1. 选一笔成功交易，保存原始日志或 jsonParsed 交易，记下预期池 ID、双边整数和方向。再选一笔多跳或缺元数据的反例。
2. EVM 从 [evm.js](src/evm.js) 的 schemas 登记事件。当前只支持单个 ABI 字的整数、地址和 bytes32，新类型需要新增解码逻辑和对照测试。特殊池要在 [pools.js](src/pools.js) 明确事件视角、池的唯一标识和查币方式。新增格式应单独分支，避免套用 Balancer 的字段。
3. Solana 从官方 IDL 确定程序地址、指令标识、小端参数和账户顺序。在 [idl.js](src/idl.js) 中按账户顺序分组，指令表用八字节标识映射到指令名和按序排列的 `字段名:类型`，再在 transferFill 或独立的事件处理函数中核对实际资金流。
4. 用 [测试样例](test/pools.test.js) 回归整数、精度、错误管理器、错配金库、缺元数据的行为。最后跑一块主网并核对数据库中的事件数量。

### 对照上游原始定义

- V4 的 [事件字段](https://github.com/Uniswap/v4-core/blob/main/src/interfaces/IPoolManager.sol)、[PoolKey 映射](https://github.com/Uniswap/v4-periphery/blob/main/src/PositionManager.sol) 和 [各网络部署地址](https://developers.uniswap.org/docs/protocols/v4/deployments)。
- Curve 的 [StableSwap NG](https://github.com/curvefi/stableswap-ng/blob/main/contracts/main/CurveStableSwapNG.vy) 与 [Tricrypto NG](https://github.com/curvefi/tricrypto-ng/blob/main/contracts/main/CurveTricryptoOptimizedWETH.vy)。
- Balancer 的 [V2 Vault](https://github.com/balancer/balancer-v2-monorepo/blob/master/pkg/interfaces/contracts/vault/IVault.sol) 和 [V3 Vault](https://github.com/balancer/balancer-v3-monorepo/blob/main/pkg/interfaces/contracts/vault/IVaultEvents.sol)。
- Orca 的 [swap](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/instructions/swap.rs) 与 [swap_v2](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/instructions/v2/swap.rs)。
- Meteora 的 [DLMM](https://github.com/MeteoraAg/dlmm-sdk/blob/main/ts-client/src/dlmm/idl/idl.json)、[DAMM v2](https://github.com/MeteoraAg/damm-v2-sdk/blob/main/src/idl/cp_amm.json)、[DBC](https://github.com/MeteoraAg/dynamic-bonding-curve-sdk/blob/main/packages/dynamic-bonding-curve/src/idl/dynamic-bonding-curve/idl.json) 原始 IDL。项目仅保存用到的布局快照，上游变更需重新核对。
