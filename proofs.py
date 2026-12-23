# /// script
# requires-python = ">=3.10"
# dependencies = ["z3-solver==5.5.0.0"]
# ///
"""Symbolic models of the rules in src/. See VERIFICATION.md for scope and assumptions."""
from z3 import (And, Array, Bool, If, Implies, Int, Ints, IntSort, Not, Or,
                Reals, Select, Solver, Store, sat, unsat)


def prove(name, claim, *assumptions):
    s = Solver()
    s.set(timeout=5000)
    s.add(*assumptions)
    if s.check() != sat:
        raise RuntimeError(f"{name}: inconsistent or unknown preconditions")
    s.add(Not(claim))
    result = s.check()
    if result != unsat:
        raise AssertionError((name, s.model() if result == sat else s.reason_unknown()))
    print("UNSAT", name)


# evm.js and amount.js. BigInt has no machine-word overflow.
a, b = Ints("a b")
opposite = Or(And(a > 0, b < 0), And(a < 0, b > 0))
prove("swap guard iff opposite signs", (a * b < 0) == opposite)
i, amount_in, amount_out = If(a > 0, 0, 1), If(a > 0, a, b), If(a > 0, -b, -a)
prove("positive legs reconstruct both pool deltas",
      And(amount_in > 0, amount_out > 0, i != 1 - i,
          If(i == 0, amount_in, -amount_out) == a,
          If(i == 1, amount_in, -amount_out) == b), opposite)
prove("V4 caller reversal swaps both index and amounts",
      And(If(-a > 0, 0, 1) == 1 - i, If(-a > 0, -a, -b) == amount_out,
          If(-a > 0, b, a) == amount_in), opposite)
out0, out1, shift0, shift1 = Ints("out0 out1 shift0 shift1")
prove("V2 equal in/out additions preserve the net deltas",
      And((a + shift0) - (out0 + shift0) == a - out0,
          (b + shift1) - (out1 + shift1) == b - out1))
# Just below the half-ulp at 1. This interval rounds to the midpoint at 100 digits.
k = Int("k")
x = 10 ** 77 + k
y = x + 5 * 10 ** 53
gap = x * (10 ** 24 + 5) - y * 10 ** 24
prove("a 100-digit intermediate can cross the 24-digit rounding boundary",
      And(gap > 0, 2 * gap * 10 ** 99 < x * 10 ** 24, y < 2 ** 256), k >= 1, k <= 9)
for bits in (24, 128, 256):
    half = 2 ** (bits - 1)
    word = a % (2 ** 256)
    low = word % (2 ** bits)
    prove(f"int{bits} ABI sign extension round trip",
          If(low >= half, low - 2 ** bits, low) == a, a >= -half, a < half)

# Base58. The first group may be shorter. The induction step appends nine digits.
digits = Ints("d0 d1 d2 d3 d4 d5 d6 d7 d8")
prefix = Int("prefix")
chunk, sequential = 0, prefix
for digit in digits:
    chunk = 58 * chunk + digit
    sequential = 58 * sequential + digit
prove("Base58 chunk exact in Number and equivalent to nine single steps",
      And(chunk >= 0, chunk < 2 ** 53, prefix * 58 ** 9 + chunk == sequential),
      prefix >= 0, *[And(d >= 0, d < 58) for d in digits])

# sol.js. Calls at equal or lower depth end the earlier subtree.
parent, sibling, child = Ints("parent sibling child")
prove("one CPI cannot be a direct child of two open calls",
      Not(And(child == parent + 1, child == sibling + 1)), sibling > parent)
v0, v1, deposit, withdrawal = Ints("v0 v1 deposit withdrawal")
prove("two distinct vault legs determine exactly one orientation",
      Or(And(deposit == v0, withdrawal == v1), And(deposit == v1, withdrawal == v0)),
      v0 != v1, deposit != withdrawal, Or(deposit == v0, deposit == v1),
      Or(withdrawal == v0, withdrawal == v1))

# candles.js. Inductive step after a nonempty prefix of one group.
base, quote = Reals("base quote")
reverse = Bool("reverse")
x, y = If(reverse, quote, base), If(reverse, base, quote)
prove("normalizing either direction preserves base volume and quote/base",
      And(If(reverse, y, x) == base, If(reverse, x, y) / If(reverse, y, x) == quote / base),
      base > 0, quote > 0)
low, high, previous, price = Reals("low high previous price")
lo, hi = If(price < low, price, low), If(price > high, price, high)
prove("OHLC extrema enclose every prior price and the new close",
      And(lo <= previous, hi >= previous, lo <= price, hi >= price,
          Or(lo == low, lo == price), Or(hi == high, hi == price)),
      low <= previous, previous <= high)
t, seconds = Ints("t seconds")
start = t - t % seconds
prove("unique half-open time bucket", And(start <= t, t < start + seconds,
      start % seconds == 0, Implies(And(a % seconds == 0, a <= t, t < a + seconds), a == start)),
      seconds > 0, t >= 0)

# source.js. getBlocks is assumed complete for finalized slots. A window may be empty.
h, tip = Ints("h tip")
end = If(h + 99 < tip, h + 99, tip)
prove("slot windows progress and never exceed finalized",
      And(h <= end, end <= tip, end + 1 > h, end + 1 <= h + 100), h >= 0, h <= tip)
prev, prev_hash, ph, p_hash, slot = Ints("prev prev_hash ph p_hash slot")
accepted = And(ph == prev, p_hash == prev_hash)
prove("accepted resume is forward and links both height and hash",
      And(slot > prev, ph == prev, p_hash == prev_hash), slot >= prev + 1, accepted)

# store.js. Abstract a (network,height) slice by an injective key and its ordered
# contents by an integer. Atomic COMMIT / ROLLBACK is an assumption about SQLite.
db = Array("db", IntSort(), IntSort())
key, other, rows, cursor = Ints("key other rows cursor")
ok = Bool("ok")
saved = If(ok, Store(db, key, rows), db)
new_cursor = If(ok, key, cursor)
prove("atomic replacement, replay and isolation",
      And(Select(saved, key) == rows, new_cursor == key,
          Store(saved, key, rows) == saved, Select(saved, other) == Select(db, other)),
      ok, key != other)
prove("failed transition leaves rows and cursor unchanged",
      And(saved == db, new_cursor == cursor), Not(ok))
