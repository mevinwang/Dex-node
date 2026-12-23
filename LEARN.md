# 从一条日志读到一根 K 线

先执行 `npm run demo`。挑第 2 行 V3 和第 3 行 PumpFun 看。它们都能算出「付出多少、得到多少」，但证明成交的数据在两个不同的位置。

## 1 · 对照原项目找入口

| 原文件或课程章节 | Node.js 入口 | 阅读时关注 |
|---|---|---|
| evm_consumer/apps/consumer/internal/logic/eth/producer、block | [cli.js](src/cli.js)、[source.js](src/source.js)、[rpc.js](src/rpc.js) | Go 的生产消费流程简化为逐块 await，网络和解析分开 |
| evm_consumer/pkg/constants/events.go、eth/exchange | [evm.js](src/evm.js) 的 schemas、decode | ethers 从 ABI 计算 topic，decode 根据预先计算的字段位置逐条解码，保留同一合约多次兑换 |
| eth/pair、eth/token、eth/multicall、block/price.go | pools.js 的 batch、enrichRows 和 [amount.js](src/amount.js) | 用同一高度读池和代币，避免拿今天的元数据拼历史样本 |
| web3fun-Dex/2.交易解析 的 3、5、6、10–14、19 章 | [sol.js](src/sol.js) 的 parseSol、read、pumpFill、transferFill | 区分顶层指令、内部调用与真正成交量 |
| web3fun-Dex/6.实战 的 12–17、26 章和 evm_consumer/model | [store.js](src/store.js)、[candles.js](src/candles.js) | 断点、事务、按池和时间分组 |

建议先在 [测试](test/parser.test.js) 中给 decode 和 parseSol 打断点，运行 `node --test --test-name-pattern='V3|PumpFun'`。这样每次输入相同，便于观察。需要调试器时用 VS Code 的 JavaScript 调试终端运行该命令。

## 2 · Ethereum 如何从带符号整数还原成交

打开 [V3.json](fixtures/V3.json)。这是以太坊主网 26694774 块，logIndex 为 0x22，即十进制 34。

1. address 是发出日志的合约。topics[0] 以 0xc42079f9 开头，对应 V3 Swap。topics[1]、topics[2] 是 indexed 参数 sender 和 recipient，可能是路由合约。data 承载其余参数。
2. 在 decode 里看按 ABI 布局读出的 amount0 和 amount1。池的 token0 减少 3982005786365944832，token1 增加 4247536601694217768。站在交易者一侧，输入是 token1，输出是 token0。V2 有四个无符号量，先分别计算 in − out，再用同一套方向判断。
3. 打开 [metadata.json](fixtures/metadata.json)，找到 0xb25a 开头的池。token0 为 NVDAon，token1 为 CBRSon，精度都是 18。线上先调 token0、token1、factory，再按去重后的代币地址调 decimals 和 symbol。离线使用当时保存的元数据。
4. 输入为 4.247536601694217768 CBRSon，输出为 3.982005786365944832 NVDAon。相除得 0.9374859265 NVDAon/CBRSon。raw 用字符串保留整数，方向判断用 BigInt，除法用 decimal.js，输出汇率保留最多 24 位有效数字。

**练习** 打开 [V2 样本](fixtures/V2.json)。如果习惯性地认为所有代币都是 18 位，NEAR 数量会放大多少倍？在 metadata.json 中它有 24 位，因此会高估一百万倍。

## 3 · Solana 怎样区分下单条件和执行结果

打开 [PumpFun.json](fixtures/PumpFun.json)。从 transaction.message.instructions[2] 开始，找 meta.innerInstructions 中 index 为 2 的组。

1. programId 选中 Pump.fun。用 [decode58](src/base58.js) 解码 data，前 8 字节为 1c92de7726c469d5。在 [idl.js](src/idl.js) 搜索这个值，得到 sell_v3。后续两个 u64 是小端整数。相同指令名在不同程序里可能共用标识，所以先选程序。
2. 按 IDL 顺序给 accounts 中的地址命名。这里有 base_mint、quote_mint、bonding_curve 和 user。外层指令在输出中标为 2.0。组内第一个内部调用是 2.1，以此类推，编号和调用深度是两个概念。
3. fields.amount 为 10490363030956，min_sol_output 为 182370。后者只是最低可接受量。pumpFill 找同一调用下的 Anchor 事件 CPI，核对用户、mint 和买卖方向，从 TradeEvent 读出 1841182270。若错误地使用最低输出，算出的汇率会低约一万倍。
4. 从交易前后 token balance 读取精度。卖出 10490363.030956 枚 base，事件记录的报价量为 1.84118227 SOL。这里以 WSOL mint 标记 SOL 计价。Pump.fun 使用事件报价量，PumpSwap 使用用户侧 quote 字段。手续费、账户租金和交易费会影响钱包实际净变化。
5. 在 [PumpSwap 样本](fixtures/PumpSwap.json) 里找两次兑换。聚合器会在一次交易中多次调用池子。每次调用只收集 stackHeight 高一层的直接子调用，遇到同级或更低级就停止。Raydium 则匹配用户输入、输出账户的 SPL 转账。两边不能唯一匹配时只保留指令。转账税可能造成实际到账差异。

验证方法是暂时在内存里清空 meta.innerInstructions，再调用 parseSol。测试 limits never become fills 已演示，指令仍可读，trade 会消失。未知指令、缺少调用深度、未覆盖的版本和部分复杂路由都可能没有成交记录。解析器不会拿滑点阈值猜成交。

## 4 · 如何做行情

trade.outputPerInput 的单位随交易方向变化。假设先用 2 A 换到 6 B，后用 8 B 换到 2 A。原始汇率分别是 3 和 0.25。做 A/B K 线时，固定 A 为 base，两次都用 B 数量除以 A 数量，价格就是 3 和 4，成交量为 4 A。candles 按区块时间分桶，同块按写入顺序决定开收盘。

想扩展协议时，先保存一份成功交易和一份失败或多跳样本。EVM 在 schemas 增加事件并核对 indexed 顺序。Solana 在 idl.js 增加程序地址、指令标识、账户布局和支持的参数前缀，再定义成交证据。最后在测试里断言原始整数、方向和缺数据时的行为。

## 资料和版本

- [ethers ABI](https://docs.ethers.org/v6/api/abi/) 和 [Solana getBlock](https://solana.com/docs/rpc/http/getblock) 可对照两种输入结构。
- Pump.fun 取自 [官方 pump.json](https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump.json)。PumpSwap 使用本地 5.核心业务/pumpswap/pump_amm.json。Raydium 使用本地 2.交易解析 第 11、12 章，V4 标签对照 [官方 instruction.rs](https://github.com/raydium-io/raydium-amm/blob/master/program/src/instruction.rs)。
- 项目内 idl.js 是字段子集快照，不会随上游自动变化。fixtures 是公开 RPC 的日志或 jsonParsed 交易样本，用于验证解析结果，不能用作原始签名字节。Four.meme 买卖仅做了合成日志测试。
