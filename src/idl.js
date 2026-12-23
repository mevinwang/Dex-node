// Ordered account names shared by all instructions in a layout. Field order is wire order.
const words = (s) => s.trim().split(/\s+/)
const fields = (names) => names.map((pair) => pair.split(':'))

function program(name, layouts, eventFields) {
  const instructions = {}
  for (const [accounts, variants] of layouts) {
    const keys = words(accounts)
    for (const [tag, spec] of Object.entries(variants)) {
      if (instructions[tag]) throw Error('Duplicate instruction ' + tag)
      const [name, ...args] = words(spec)
      instructions[tag] = { name, accounts: keys, args: fields(args) }
    }
  }
  const result = { name, instructions }
  if (eventFields) result.events = Object.fromEntries(
    Object.entries(eventFields).map(([tag, spec]) => [tag, fields(words(spec))]),
  )
  return result
}

export default {
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': program('PumpFun', [
    [`global fee_recipient mint bonding_curve associated_bonding_curve associated_user user
      system_program token_program creator_vault event_authority program global_volume_accumulator
      user_volume_accumulator fee_config fee_program`, {
      '66063d1201daebea': 'buy amount:u64 max_sol_cost:u64',
      '38fc74089edfcd5f': 'buy_exact_sol_in spendable_sol_in:u64 min_tokens_out:u64',
    }],
    [`global base_mint quote_mint base_token_program quote_token_program associated_token_program
      fee_recipient associated_quote_fee_recipient buyback_fee_recipient
      associated_quote_buyback_fee_recipient bonding_curve associated_base_bonding_curve
      associated_quote_bonding_curve user associated_base_user associated_quote_user creator_vault
      associated_creator_vault sharing_config global_volume_accumulator user_volume_accumulator
      associated_user_volume_accumulator fee_config fee_program system_program event_authority
      program`, {
      'c2ab1c46684d5b2f': 'buy_exact_quote_in_v2 spendable_quote_in:u64 min_tokens_out:u64',
      'b817ee6167c5d33d': 'buy_v2 amount:u64 max_sol_cost:u64',
    }],
    [`global base_mint quote_mint base_token_program quote_token_program bonding_curve
      associated_base_bonding_curve associated_quote_bonding_curve user associated_base_user
      associated_quote_user user_volume_accumulator fee_config buyback_fee_recipient system_program
      event_authority program`, {
      'e1f7501ed5b38488': 'buy_exact_quote_in_v3 spendable_quote_in:u64 min_tokens_out:u64',
      '07051dc4f5176550': 'buy_v3 amount:u64 max_sol_cost:u64',
      '1c92de7726c469d5': 'sell_v3 amount:u64 min_sol_output:u64',
    }],
    [`mint mint_authority bonding_curve associated_bonding_curve global mpl_token_metadata metadata
      user system_program token_program associated_token_program rent event_authority program`, {
      '181ec828051c0777': 'create',
    }],
    [`mint mint_authority bonding_curve associated_bonding_curve global user system_program
      token_program associated_token_program mayhem_program_id global_params sol_vault mayhem_state
      mayhem_token_vault event_authority program`, {
      'd6904cec5f8b31b4': 'create_v2',
    }],
    [`global user system_program`, {
      'afaf6d1f0d989bed': 'initialize',
    }],
    [`global withdraw_authority mint bonding_curve associated_bonding_curve user system_program
      token_program pump_amm pool pool_authority pool_authority_mint_account
      pool_authority_wsol_account amm_global_config wsol_mint lp_mint user_pool_token_account
      pool_base_token_account pool_quote_token_account token_2022_program associated_token_program
      pump_amm_event_authority event_authority program rent`, {
      '9beae792ec9ea21e': 'migrate',
    }],
    [`mint bonding_curve sharing_config event_authority program`, {
      '577c34bf3426d6e8': 'migrate_bonding_curve_creator',
    }],
    [`global withdraw_authority base_mint quote_mint bonding_curve associated_base_bonding_curve
      associated_quote_bonding_curve user system_program pump_amm pool pool_authority
      pool_authority_mint_account pool_authority_quote_account amm_global_config lp_mint
      user_pool_token_account pool_base_token_account pool_quote_token_account base_token_program
      quote_token_program token_2022_program associated_token_program pump_amm_event_authority rent
      event_authority program`, {
      'bbcb121fceedfe29': 'migrate_v2',
    }],
    [`global fee_recipient mint bonding_curve associated_bonding_curve associated_user user
      system_program creator_vault token_program event_authority program fee_config fee_program`, {
      '33e685a4017f83ad': 'sell amount:u64 min_sol_output:u64',
    }],
    [`global base_mint quote_mint base_token_program quote_token_program associated_token_program
      fee_recipient associated_quote_fee_recipient buyback_fee_recipient
      associated_quote_buyback_fee_recipient bonding_curve associated_base_bonding_curve
      associated_quote_bonding_curve user associated_base_user associated_quote_user creator_vault
      associated_creator_vault sharing_config user_volume_accumulator
      associated_user_volume_accumulator fee_config fee_program system_program event_authority
      program`, {
      '5df6823ce7e940b2': 'sell_v2 amount:u64 min_sol_output:u64',
    }],
  ], {
    'bddb7fd34ee661ee': `mint:pubkey sol_amount:u64 token_amount:u64 is_buy:bool user:pubkey timestamp:i64
       virtual_sol_reserves:u64 virtual_token_reserves:u64 real_sol_reserves:u64
       real_token_reserves:u64 fee_recipient:pubkey fee_basis_points:u64 fee:u64 creator:pubkey
       creator_fee_basis_points:u64 creator_fee:u64 track_volume:bool total_unclaimed_tokens:u64
       total_claimed_tokens:u64 current_sol_volume:u64 last_update_timestamp:i64 ix_name:string
       mayhem_mode:bool cashback_fee_basis_points:u64 cashback:u64 buyback_fee_basis_points:u64
       buyback_fee:u64 shareholders:shareholders quote_mint:pubkey quote_amount:u64`,
  }),

  'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA': program('PumpSwap', [
    [`pool user global_config base_mint quote_mint user_base_token_account user_quote_token_account
      pool_base_token_account pool_quote_token_account protocol_fee_recipient
      protocol_fee_recipient_token_account base_token_program quote_token_program system_program
      associated_token_program event_authority program coin_creator_vault_ata
      coin_creator_vault_authority global_volume_accumulator user_volume_accumulator fee_config
      fee_program`, {
      '66063d1201daebea': 'buy base_amount_out:u64 max_quote_amount_in:u64',
      'c62e1552b4d9e870': 'buy_exact_quote_in spendable_quote_in:u64 min_base_amount_out:u64',
    }],
    [`pool user global_config base_mint quote_mint user_base_token_account user_quote_token_account
      pool_base_token_account pool_quote_token_account base_token_program quote_token_program
      system_program user_volume_accumulator fee_config buyback_fee_recipient event_authority program`, {
      'c2ab1c46684d5b2f': 'buy_exact_quote_in_v2 spendable_quote_in:u64 min_base_amount_out:u64',
      'b817ee6167c5d33d': 'buy_v2 base_amount_out:u64 max_quote_amount_in:u64',
      '5df6823ce7e940b2': 'sell_v2 base_amount_in:u64 min_quote_amount_out:u64',
    }],
    [`pool global_config creator base_mint quote_mint lp_mint user_base_token_account
      user_quote_token_account user_pool_token_account pool_base_token_account
      pool_quote_token_account system_program token_2022_program base_token_program
      quote_token_program associated_token_program event_authority program`, {
      'e992d18ecf6840bc': 'create_pool index:u16 base_amount_in:u64 quote_amount_in:u64',
    }],
    [`pool global_config user base_mint quote_mint lp_mint user_base_token_account
      user_quote_token_account user_pool_token_account pool_base_token_account
      pool_quote_token_account token_program token_2022_program event_authority program`, {
      'f223c68952e1f2b6': `deposit lp_token_amount_out:u64 max_base_amount_in:u64 max_quote_amount_in:u64`,
      'b712469c946da122': `withdraw lp_token_amount_in:u64 min_base_amount_out:u64 min_quote_amount_out:u64`,
    }],
    [`pool sharing_config event_authority program`, {
      'd0089f044aaf103a': 'migrate_pool_coin_creator',
    }],
    [`pool user global_config base_mint quote_mint user_base_token_account user_quote_token_account
      pool_base_token_account pool_quote_token_account protocol_fee_recipient
      protocol_fee_recipient_token_account base_token_program quote_token_program system_program
      associated_token_program event_authority program coin_creator_vault_ata
      coin_creator_vault_authority fee_config fee_program`, {
      '33e685a4017f83ad': 'sell base_amount_in:u64 min_quote_amount_out:u64',
    }],
  ], {
    '67f4521f2cf57777': `timestamp:i64 base_amount_out:u64 max_quote_amount_in:u64 user_base_token_reserves:u64
       user_quote_token_reserves:u64 pool_base_token_reserves:u64 pool_quote_token_reserves:u64
       quote_amount_in:u64 lp_fee_basis_points:u64 lp_fee:u64 protocol_fee_basis_points:u64
       protocol_fee:u64 quote_amount_in_with_lp_fee:u64 user_quote_amount_in:u64 pool:pubkey
       user:pubkey`,
    '3e2f370aa503dc2a': `timestamp:i64 base_amount_in:u64 min_quote_amount_out:u64 user_base_token_reserves:u64
       user_quote_token_reserves:u64 pool_base_token_reserves:u64 pool_quote_token_reserves:u64
       quote_amount_out:u64 lp_fee_basis_points:u64 lp_fee:u64 protocol_fee_basis_points:u64
       protocol_fee:u64 quote_amount_out_without_lp_fee:u64 user_quote_amount_out:u64 pool:pubkey
       user:pubkey`,
  }),

  'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C': program('RaydiumCPMM', [
    [`creator ammConfig authority poolState token0Mint token1Mint lpMint creatorToken0 creatorToken1
      creatorLpToken token0Vault token1Vault createPoolFee observationState tokenProgram
      token0Program token1Program associatedTokenProgram systemProgram rent`, {
      'afaf6d1f0d989bed': 'initialize initAmount0:u64 initAmount1:u64 openTime:u64',
    }],
    [`owner authority poolState ownerLpToken token0Account token1Account token0Vault token1Vault
      tokenProgram tokenProgram2022 vault0Mint vault1Mint lpMint`, {
      'f223c68952e1f2b6': `deposit lpTokenAmount:u64 maximumToken0Amount:u64 maximumToken1Amount:u64`,
    }],
    [`owner authority poolState ownerLpToken token0Account token1Account token0Vault token1Vault
      tokenProgram tokenProgram2022 vault0Mint vault1Mint lpMint memoProgram`, {
      'b712469c946da122': `withdraw lpTokenAmount:u64 minimumToken0Amount:u64 minimumToken1Amount:u64`,
    }],
    [`payer authority ammConfig poolState inputTokenAccount outputTokenAccount inputVault outputVault
      inputTokenProgram outputTokenProgram inputTokenMint outputTokenMint observationState`, {
      '8fbe5adac41e33de': 'swap_base_input amountIn:u64 minimumAmountOut:u64',
      '37d96256a34ab4ad': 'swap_base_output maxAmountIn:u64 amountOut:u64',
    }],
  ]),

  'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK': program('RaydiumCLMM', [
    [`poolCreator ammConfig poolState tokenMint0 tokenMint1 tokenVault0 tokenVault1 observationState
      tickArrayBitmap tokenProgram0 tokenProgram1 systemProgram rent`, {
      'e992d18ecf6840bc': 'create_pool sqrtPriceX64:u128 openTime:u64',
    }],
    [`nftOwner nftAccount poolState protocolPosition personalPosition tickArrayLower tickArrayUpper
      tokenAccount0 tokenAccount1 tokenVault0 tokenVault1 tokenProgram`, {
      '2e9cf3760dcdfbb2': 'increase_liquidity liquidity:u128 amount0Max:u64 amount1Max:u64',
    }],
    [`nftOwner nftAccount poolState protocolPosition personalPosition tickArrayLower tickArrayUpper
      tokenAccount0 tokenAccount1 tokenVault0 tokenVault1 tokenProgram tokenProgram2022 vault0Mint
      vault1Mint`, {
      '851d59df45eeb00a': 'increase_liquidity_v2 liquidity:u128 amount0Max:u64 amount1Max:u64',
    }],
    [`nftOwner nftAccount personalPosition poolState protocolPosition tokenVault0 tokenVault1
      tickArrayLower tickArrayUpper recipientTokenAccount0 recipientTokenAccount1 tokenProgram`, {
      'a026d06f685b2c01': 'decrease_liquidity liquidity:u128 amount0Min:u64 amount1Min:u64',
    }],
    [`nftOwner nftAccount personalPosition poolState protocolPosition tokenVault0 tokenVault1
      tickArrayLower tickArrayUpper recipientTokenAccount0 recipientTokenAccount1 tokenProgram
      tokenProgram2022 memoProgram vault0Mint vault1Mint`, {
      '3a7fbc3e4f52c460': 'decrease_liquidity_v2 liquidity:u128 amount0Min:u64 amount1Min:u64',
    }],
    [`payer ammConfig poolState inputTokenAccount outputTokenAccount inputVault outputVault
      observationState tokenProgram tickArray`, {
      'f8c69e91e17587c8': `swap amount:u64 otherAmountThreshold:u64 sqrtPriceLimitX64:u128 isBaseInput:bool`,
    }],
    [`payer ammConfig poolState inputTokenAccount outputTokenAccount inputVault outputVault
      observationState tokenProgram tokenProgram2022 memoProgram inputVaultMint outputVaultMint`, {
      '2b04ed0b1ac91e62': `swap_v2 amount:u64 otherAmountThreshold:u64 sqrtPriceLimitX64:u128 isBaseInput:bool`,
    }],
    [`payer inputTokenAccount inputTokenMint tokenProgram tokenProgram2022 memoProgram`, {
      '457d73daf5baf2c4': 'swap_router_base_in amountIn:u64 amountOutMinimum:u64',
    }],
  ]),

  'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj': program('LaunchLab', [
    [`payer authority global_config platform_config pool_state user_base_token user_quote_token
      base_vault quote_vault base_token_mint quote_token_mint base_token_program quote_token_program
      event_authority program`, {
      'faea0d7bd59c13ec': 'buy_exact_in amount_in:u64 minimum_amount_out:u64 share_fee_rate:u64',
      '18d3742869039938': 'buy_exact_out amount_out:u64 maximum_amount_in:u64 share_fee_rate:u64',
      '9527de9bd37c981a': 'sell_exact_in amount_in:u64 minimum_amount_out:u64 share_fee_rate:u64',
      '5fc8472208090ba6': 'sell_exact_out amount_out:u64 maximum_amount_in:u64 share_fee_rate:u64',
    }],
    [`payer creator global_config platform_config authority pool_state base_mint quote_mint
      base_vault quote_vault metadata_account base_token_program quote_token_program metadata_program
      system_program rent_program event_authority program`, {
      'afaf6d1f0d989bed': 'initialize',
    }],
    [`payer base_mint quote_mint openbook_program market request_queue event_queue bids asks
      market_vault_signer market_base_vault market_quote_vault amm_program amm_pool amm_authority
      amm_open_orders amm_lp_mint amm_base_vault amm_quote_vault amm_target_orders amm_config
      amm_create_fee_destination authority pool_state global_config base_vault quote_vault
      pool_lp_token spl_token_program associated_token_program system_program rent_program`, {
      'cf52c091fecf91df': `migrate_to_amm base_lot_size:u64 quote_lot_size:u64 market_vault_signer_nonce:u8`,
    }],
    [`payer base_mint quote_mint platform_config cpswap_program cpswap_pool cpswap_authority
      cpswap_lp_mint cpswap_base_vault cpswap_quote_vault cpswap_config cpswap_create_pool_fee
      cpswap_observation lock_program lock_authority lock_lp_vault authority pool_state global_config
      base_vault quote_vault pool_lp_token base_token_program quote_token_program
      associated_token_program system_program rent_program metadata_program`, {
      '885cc8671cda908c': 'migrate_to_cpswap',
    }],
  ]),

  'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo': program('MeteoraDLMM', [
    [`lb_pair bin_array_bitmap_extension reserve_x reserve_y user_token_in user_token_out
      token_x_mint token_y_mint oracle host_fee_in user token_x_program token_y_program
      event_authority program`, {
      'f8c69e91e17587c8': 'swap amount_in:u64 min_amount_out:u64',
      'fa49652126cf4bb8': 'swap_exact_out max_in_amount:u64 out_amount:u64',
      '38ade6d0ade49ccd': 'swap_with_price_impact amount_in:u64',
    }],
    [`lb_pair bin_array_bitmap_extension reserve_x reserve_y user_token_in user_token_out
      token_x_mint token_y_mint oracle host_fee_in user token_x_program token_y_program memo_program
      event_authority program`, {
      '414b3f4ceb5b5b88': 'swap2 amount_in:u64 min_amount_out:u64',
      '2bd7f784893cf351': 'swap_exact_out2 max_in_amount:u64 out_amount:u64',
      '4a62c0d6b1334b33': 'swap_with_price_impact2 amount_in:u64',
    }],
  ]),

  'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG': program('MeteoraDAMMv2', [
    [`pool_authority pool input_token_account output_token_account token_a_vault token_b_vault
      token_a_mint token_b_mint payer token_a_program token_b_program referral_token_account
      event_authority program`, {
      'f8c69e91e17587c8': 'swap amount_in:u64 minimum_amount_out:u64',
      '414b3f4ceb5b5b88': 'swap2 amount_0:u64 amount_1:u64 swap_mode:u8',
    }],
  ]),

  'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN': program('MeteoraDBC', [
    [`pool_authority config pool input_token_account output_token_account base_vault quote_vault
      base_mint quote_mint payer token_base_program token_quote_program referral_token_account
      event_authority program`, {
      'f8c69e91e17587c8': 'swap amount_in:u64 minimum_amount_out:u64',
      '414b3f4ceb5b5b88': 'swap2 amount_0:u64 amount_1:u64 swap_mode:u8',
      'b75d992818e6c297': 'swap2_with_transfer_hook amount_0:u64 amount_1:u64 swap_mode:u8',
    }],
  ]),

  'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc': program('OrcaWhirlpool', [
    [`token_program token_authority whirlpool token_owner_account_a token_vault_a
      token_owner_account_b token_vault_b tick_array_0 tick_array_1 tick_array_2 oracle`, {
      'f8c69e91e17587c8': `swap amount:u64 other_amount_threshold:u64 sqrt_price_limit:u128
         amount_specified_is_input:bool a_to_b:bool`,
    }],
    [`token_program_a token_program_b memo_program token_authority whirlpool token_mint_a
      token_mint_b token_owner_account_a token_vault_a token_owner_account_b token_vault_b
      tick_array_0 tick_array_1 tick_array_2 oracle`, {
      '2b04ed0b1ac91e62': `swap_v2 amount:u64 other_amount_threshold:u64 sqrt_price_limit:u128
         amount_specified_is_input:bool a_to_b:bool`,
    }],
  ]),
}
