#![allow(unexpected_cfgs, deprecated)]

use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::{
    account_info::AccountInfo,
    clock::Clock,
    entrypoint, entrypoint::ProgramResult,
    hash::hash,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    program_pack::Pack,
    pubkey, pubkey::Pubkey,
    rent::Rent,
    system_instruction, system_program,
    sysvar::Sysvar,
};
use spl_token::state::{Account as TokenAccount, Mint};

entrypoint!(process);
type Result<T> = std::result::Result<T, ProgramError>;

const ATA: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const USDC: Pubkey = pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const POOL_SIZE: usize = 192;
const POSITION_SIZE: usize = 560;
const PRICE_SIZE: usize = 122;
const CLAIM_SIZE: usize = 121;
const STAKE_SIZE: usize = 97;
const UNSET: u64 = u64::MAX;
const MAX_EXPOSURE: u64 = 1_000_000_000;
const MIN_HOLD_SECONDS: i64 = 900;
const MAX_LEVERAGE: u16 = 1000;
const STANDARD_LEVERAGE: u16 = 10;
const HIGH_LEVERAGE_QUOTE_SKEW: i64 = 15;
const EXTENDED_POSITION: u8 = 0x80;
const CASH_BUFFER: u64 = 1_000_000;
const REWARD_SCALE: u128 = 1_000_000_000_000;
type Coin = [u8; 64];

#[derive(BorshSerialize, BorshDeserialize)]
struct Pool {
    tag: u8,
    authority: Pubkey,
    oracle: Pubkey,
    interval: u16,
    tail: u64,
    head: u64,
    owed: u64,
    commitment: u64,
    reward_budget: u64,
    total_stake: u64,
    reward_per_unit: u128,
}

#[derive(BorshSerialize, BorshDeserialize)]
struct Position {
    tag: u8,
    status: u8,
    owner: Pubkey,
    pool: Pubkey,
    nonce: u64,
    open_round: i64,
    close_round: i64,
    margin: u64,
    leverage: u8,
    long: bool,
    count: u8,
    assets: [Coin; 5],
    weights: [u16; 5],
    entry: [u64; 5],
    exit: [u64; 5],
    returned: u64,
    profit: u64,
    claim: u64,
    reward: u64,
    // Stored in the original account padding. Existing accounts decode as version 1.
    leverage_high: u8,
    activated_at: i64,
    marked_round: i64,
}

impl Position {
    fn extended(&self) -> bool { self.leverage_high & EXTENDED_POSITION != 0 }
    fn leverage(&self) -> u16 {
        u16::from(self.leverage) | (u16::from(self.leverage_high & !EXTENDED_POSITION) << 8)
    }
    fn monitored(&self) -> bool { self.leverage() > STANDARD_LEVERAGE }
    fn max_profit(&self) -> u64 {
        max_profit(self.margin, if self.extended() { self.leverage() } else { 1 })
    }
}

#[derive(BorshSerialize, BorshDeserialize)]
struct Price {
    tag: u8,
    pool: Pubkey,
    coin: Coin,
    round: i64,
    updated: i64,
    value: u64,
    liquid: bool,
}

#[derive(BorshSerialize, BorshDeserialize)]
struct Claim {
    tag: u8,
    pool: Pubkey,
    owner: Pubkey,
    position: Pubkey,
    sequence: u64,
    remaining: u64,
    paid: u64,
}

#[derive(BorshSerialize, BorshDeserialize)]
struct Stake {
    tag: u8,
    pool: Pubkey,
    owner: Pubkey,
    amount: u64,
    checkpoint: u128,
    accrued: u64,
}

#[derive(BorshDeserialize)]
enum Instruction {
    Initialize { interval: u16 },
    Open { nonce: u64, margin: u64, leverage: u8, long: bool, count: u8, assets: [Coin; 5], weights: [u16; 5] },
    Publish { coin: Coin, round: i64, price: u64, updated: i64, liquid: bool },
    Activate,
    Close,
    Settle,
    Pay,
    Refund,
    AdvanceClose,
    Stake { amount: u64 },
    Unstake { amount: u64 },
    Distribute,
    ClaimRewards,
    OpenLeveraged { nonce: u64, margin: u64, leverage: u16, long: bool, count: u8, assets: [Coin; 5], weights: [u16; 5] },
    CheckMark,
}

fn require(condition: bool, code: u32) -> ProgramResult {
    if condition { Ok(()) } else { Err(ProgramError::Custom(code)) }
}

fn load<T: BorshDeserialize>(account: &AccountInfo, program: &Pubkey, size: usize, tag: u8) -> Result<T> {
    require(account.owner == program && account.data_len() == size, 1)?;
    let data = account.try_borrow_data()?;
    require(data[0] == tag, 1)?;
    T::deserialize(&mut &data[..]).map_err(|_| ProgramError::InvalidAccountData)
}

fn save<T: BorshSerialize>(account: &AccountInfo, state: &T) -> ProgramResult {
    state.serialize(&mut &mut account.try_borrow_mut_data()?[..]).map_err(|_| ProgramError::InvalidAccountData)
}

fn create<'a>(
    program: &Pubkey, payer: &AccountInfo<'a>, account: &AccountInfo<'a>,
    system: &AccountInfo<'a>, seeds: &[&[u8]], size: usize, owner: &Pubkey,
) -> ProgramResult {
    let (address, bump) = Pubkey::find_program_address(seeds, program);
    require(payer.is_signer && address == *account.key && *system.key == system_program::ID, 2)?;
    require(account.owner == &system_program::ID && account.data_is_empty(), 2)?;
    let bump = [bump];
    let signer: Vec<&[u8]> = seeds.iter().copied().chain(std::iter::once(bump.as_slice())).collect();
    let rent = Rent::get()?.minimum_balance(size);
    if account.lamports() == 0 {
        return invoke_signed(
            &system_instruction::create_account(payer.key, account.key, rent, size as u64, owner),
            &[payer.clone(), account.clone(), system.clone()], &[&signer],
        );
    }
    let needed = rent.saturating_sub(account.lamports());
    if needed > 0 {
        invoke(&system_instruction::transfer(payer.key, account.key, needed), &[payer.clone(), account.clone(), system.clone()])?;
    }
    invoke_signed(&system_instruction::allocate(account.key, size as u64), &[account.clone(), system.clone()], &[&signer])?;
    invoke_signed(&system_instruction::assign(account.key, owner), &[account.clone(), system.clone()], &[&signer])
}

fn token_account(account: &AccountInfo, owner: &Pubkey, mint: &Pubkey) -> Result<TokenAccount> {
    let (address, _) = Pubkey::find_program_address(&[owner.as_ref(), spl_token::ID.as_ref(), mint.as_ref()], &ATA);
    require(account.key == &address && account.owner == &spl_token::ID, 3)?;
    let token = TokenAccount::unpack(&account.try_borrow_data()?)?;
    require(&token.owner == owner && &token.mint == mint, 3)?;
    Ok(token)
}

fn move_tokens<'a>(
    from: &AccountInfo<'a>, to: &AccountInfo<'a>, owner: &AccountInfo<'a>,
    token: &AccountInfo<'a>, amount: u64, signer: &[&[&[u8]]],
) -> ProgramResult {
    require(token.key == &spl_token::ID, 3)?;
    if amount == 0 { return Ok(()); }
    invoke_signed(
        &spl_token::instruction::transfer(token.key, from.key, to.key, owner.key, &[], amount)?,
        &[from.clone(), to.clone(), owner.clone(), token.clone()], signer,
    )
}

fn next_round(now: i64, interval: u16) -> i64 {
    let interval = i64::from(interval);
    (now.div_euclid(interval) + 1) * interval
}

fn deadline(round: i64, interval: u16) -> i64 {
    round + (i64::from(interval) - 1).min(120)
}

fn valid_coin(coin: &Coin) -> bool {
    let end = coin.iter().position(|byte| *byte == 0).unwrap_or(coin.len());
    end > 0 && coin[end..].iter().all(|x| *x == 0)
        && coin[..end].iter().all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || b"-_.".contains(x))
}

fn max_profit(margin: u64, leverage: u16) -> u64 {
    margin.max(margin * u64::from(leverage) / 10) * 9 / 10
}

fn eligible_for_high_leverage(coin: &Coin) -> bool {
    [b"bitcoin".as_slice(), b"ethereum", b"solana"]
        .iter().any(|id| coin.starts_with(id) && coin[id.len()] == 0)
}

fn initialize(program: &Pubkey, accounts: &[AccountInfo], interval: u16) -> ProgramResult {
    let [authority, oracle, usdc, pool, reward, token, system, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require((30..=300).contains(&interval) && authority.key != oracle.key && usdc.key == &USDC
        && usdc.owner == &spl_token::ID && token.key == &spl_token::ID, 6)?;
    require(Mint::unpack(&usdc.try_borrow_data()?)?.decimals == 6, 6)?;
    create(program, authority, pool, system, &[b"pool", authority.key.as_ref()], POOL_SIZE, program)?;
    create(program, authority, reward, system, &[b"reward", pool.key.as_ref()], Mint::LEN, &spl_token::ID)?;
    invoke(&spl_token::instruction::initialize_mint2(token.key, reward.key, pool.key, None, 6)?, &[reward.clone(), token.clone()])?;
    save(pool, &Pool {
        tag: 1, authority: *authority.key, oracle: *oracle.key, interval,
        tail: 0, head: 0, owed: 0, commitment: 0, reward_budget: 0, total_stake: 0, reward_per_unit: 0,
    })
}

#[allow(clippy::too_many_arguments)]
fn open(
    program: &Pubkey, accounts: &[AccountInfo], nonce: u64, margin: u64, leverage: u16,
    long: bool, count: u8, assets: [Coin; 5], weights: [u16; 5],
) -> ProgramResult {
    let [user, pool_ai, position, source, escrow, vault, token, system, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let mut pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    require(user.is_signer && (2..=5).contains(&count) && (1..=MAX_LEVERAGE).contains(&leverage), 7)?;
    require((1_000_000..=100_000_000).contains(&margin), 7)?;
    let selected = usize::from(count);
    require(weights[..selected].iter().all(|w| *w > 0)
        && weights[..selected].iter().map(|w| u32::from(*w)).sum::<u32>() == 10_000, 7)?;
    for (index, asset) in assets.iter().take(selected).enumerate() {
        require(valid_coin(asset) && !assets[..index].contains(asset), 7)?;
        require(leverage <= STANDARD_LEVERAGE || eligible_for_high_leverage(asset), 15)?;
    }
    let cash = token_account(vault, pool_ai.key, &USDC)?.amount;
    let committed = pool.commitment.checked_add(max_profit(margin, leverage)).ok_or(ProgramError::ArithmeticOverflow)?;
    require(pool.owed.saturating_add(committed).saturating_sub(cash) <= MAX_EXPOSURE, 8)?;
    token_account(source, user.key, &USDC)?;
    token_account(escrow, position.key, &USDC)?;
    let nonce_bytes = nonce.to_le_bytes();
    create(program, user, position, system, &[b"position", pool_ai.key.as_ref(), user.key.as_ref(), &nonce_bytes], POSITION_SIZE, program)?;
    move_tokens(source, escrow, user, token, margin, &[])?;
    pool.commitment = committed;
    save(pool_ai, &pool)?;
    save(position, &Position {
        tag: 2, status: 0, owner: *user.key, pool: *pool_ai.key, nonce,
        open_round: next_round(Clock::get()?.unix_timestamp, pool.interval),
        close_round: 0, margin, leverage: leverage as u8, long, count, assets, weights, entry: [0; 5],
        exit: [0; 5], returned: 0, profit: 0, claim: UNSET, reward: 0,
        leverage_high: EXTENDED_POSITION | (leverage >> 8) as u8, activated_at: 0, marked_round: 0,
    })
}

fn publish(program: &Pubkey, accounts: &[AccountInfo], coin: Coin, round: i64, value: u64, updated: i64, liquid: bool) -> ProgramResult {
    let [oracle, pool_ai, quote, system, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys); };
    let pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let now = Clock::get()?.unix_timestamp;
    require(oracle.is_signer && oracle.key == &pool.oracle, 4)?;
    require(valid_coin(&coin) && round > 0 && round % i64::from(pool.interval) == 0
        && updated >= round && updated <= now && now <= deadline(round, pool.interval)
        && (1..=1_000_000_000_000_000_000).contains(&value), 5)?;
    create(program, oracle, quote, system, &[b"price", pool_ai.key.as_ref(), hash(&coin).as_ref(), &round.to_le_bytes()], PRICE_SIZE, program)?;
    save(quote, &Price { tag: 5, pool: *pool_ai.key, coin, round, updated, value, liquid })
}

fn prices(program: &Pubkey, p: &Position, round: i64, quotes: &[AccountInfo], entry: bool) -> Result<Option<[u64; 5]>> {
    require(quotes.len() == usize::from(p.count), 5)?;
    let mut result = [0; 5];
    let mut complete = true;
    let mut earliest = i64::MAX;
    let mut latest = i64::MIN;
    for (index, account) in quotes.iter().enumerate() {
        let coin = &p.assets[index];
        let (address, _) = Pubkey::find_program_address(&[b"price", p.pool.as_ref(), hash(coin).as_ref(), &round.to_le_bytes()], program);
        require(account.key == &address, 5)?;
        if account.owner == &system_program::ID && account.data_is_empty() {
            complete = false;
        } else {
            let quote: Price = load(account, program, PRICE_SIZE, 5)?;
            require(quote.pool == p.pool && quote.coin == *coin && quote.round == round, 5)?;
            complete &= !entry || quote.liquid;
            earliest = earliest.min(quote.updated);
            latest = latest.max(quote.updated);
            result[index] = quote.value;
        }
    }
    Ok((complete && (!p.monitored() || latest - earliest <= HIGH_LEVERAGE_QUOTE_SKEW)).then_some(result))
}

fn activate(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [pool_ai, position, quotes @ ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys); };
    let mut p: Position = load(position, program, POSITION_SIZE, 2)?;
    require(p.pool == *pool_ai.key && p.status == 0, 9)?;
    p.entry = prices(program, &p, p.open_round, quotes, true)?.ok_or(ProgramError::Custom(5))?;
    p.status = 1;
    if p.extended() {
        p.activated_at = Clock::get()?.unix_timestamp;
        p.marked_round = p.open_round;
    }
    save(position, &p)
}

fn close(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [user, pool_ai, position, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys); };
    let pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let mut p: Position = load(position, program, POSITION_SIZE, 2)?;
    require(p.pool == *pool_ai.key && p.owner == *user.key && user.is_signer && p.status == 1, 9)?;
    let now = Clock::get()?.unix_timestamp;
    let ready_at = if p.extended() { p.activated_at + MIN_HOLD_SECONDS } else { now };
    p.close_round = next_round(now.max(ready_at - 1), pool.interval);
    p.status = 2;
    save(position, &p)
}

fn advance(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [pool_ai, position, quotes @ ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys); };
    let pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let mut p: Position = load(position, program, POSITION_SIZE, 2)?;
    require(p.pool == *pool_ai.key && p.status == 2 && Clock::get()?.unix_timestamp > deadline(p.close_round, pool.interval), 9)?;
    require(prices(program, &p, p.close_round, quotes, false)?.is_none(), 5)?;
    if p.monitored() {
        require(p.marked_round + i64::from(pool.interval) == p.close_round, 16)?;
        p.marked_round = p.close_round;
    }
    p.close_round += i64::from(pool.interval);
    save(position, &p)
}

fn raw_pnl(p: &Position, exit: &[u64; 5]) -> i128 {
    let mut weighted_return = 0;
    for (i, exit_price) in exit.iter().enumerate().take(usize::from(p.count)) {
        let entry = i128::from(p.entry[i]);
        weighted_return += (i128::from(*exit_price) - entry) * 1_000_000_000 * i128::from(p.weights[i]) / entry;
    }
    let margin = i128::from(p.margin);
    let direction = if p.long { 1 } else { -1 };
    let scale = 10_000_000_000_000;
    let bounded_return = weighted_return.clamp(-scale, scale);
    margin * i128::from(p.leverage()) * direction * bounded_return / scale
}

fn liquidation(p: &Position, raw: i128) -> bool {
    p.monitored() && raw * 2 <= -i128::from(p.margin)
}

fn pnl(p: &Position, raw: i128) -> i128 {
    if raw > 0 { (raw * 9 / 10).min(i128::from(p.max_profit())) }
    else if liquidation(p, raw) { -i128::from(p.margin) }
    else { raw.max(-i128::from(p.margin)) }
}

fn return_margin<'a>(
    program: &Pubkey, position: &AccountInfo<'a>, p: &Position,
    escrow: &AccountInfo<'a>, destination: &AccountInfo<'a>, vault: &AccountInfo<'a>,
    token: &AccountInfo<'a>, loss: u64,
) -> ProgramResult {
    token_account(escrow, position.key, &USDC)?;
    token_account(destination, &p.owner, &USDC)?;
    token_account(vault, &p.pool, &USDC)?;
    let nonce = p.nonce.to_le_bytes();
    let (_, bump) = Pubkey::find_program_address(&[b"position", p.pool.as_ref(), p.owner.as_ref(), &nonce], program);
    let seeds: &[&[u8]] = &[b"position", p.pool.as_ref(), p.owner.as_ref(), &nonce, &[bump]];
    move_tokens(escrow, destination, position, token, p.returned, &[seeds])?;
    move_tokens(escrow, vault, position, token, loss, &[seeds])
}

fn settle(program: &Pubkey, accounts: &[AccountInfo], mark: bool) -> ProgramResult {
    let [payer, pool_ai, position, escrow, destination, vault, token, claim, reward, rewards_to, system, quotes @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let mut pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let mut p: Position = load(position, program, POSITION_SIZE, 2)?;
    require(p.pool == *pool_ai.key, 9)?;
    let next_mark = p.marked_round + i64::from(pool.interval);
    let round = if mark {
        require(p.monitored() && (p.status == 1 || (p.status == 2 && next_mark < p.close_round)), 9)?;
        next_mark
    } else {
        require(p.status == 2, 9)?;
        require(!p.monitored() || next_mark == p.close_round, 16)?;
        p.close_round
    };
    let observation = prices(program, &p, round, quotes, false)?;
    if mark {
        p.marked_round = round;
        if let Some(exit) = observation {
            if !liquidation(&p, raw_pnl(&p, &exit)) {
                return save(position, &p);
            }
        } else {
            require(Clock::get()?.unix_timestamp > deadline(round, pool.interval), 5)?;
            return save(position, &p);
        }
        p.close_round = round;
    }
    p.exit = observation.ok_or(ProgramError::Custom(5))?;
    let raw = raw_pnl(&p, &p.exit);
    let change = pnl(&p, raw);
    let loss = change.min(0).unsigned_abs() as u64;
    p.profit = change.max(0) as u64;
    p.returned = p.margin - loss;
    p.status = if liquidation(&p, raw) { 5 } else { 3 };
    if p.profit > 0 {
        let sequence = pool.tail;
        create(program, payer, claim, system, &[b"claim", pool_ai.key.as_ref(), &sequence.to_le_bytes()], CLAIM_SIZE, program)?;
        save(claim, &Claim {
            tag: 3, pool: *pool_ai.key, owner: p.owner, position: *position.key,
            sequence, remaining: p.profit, paid: 0,
        })?;
        pool.tail = pool.tail.checked_add(1).ok_or(ProgramError::ArithmeticOverflow)?;
        pool.owed = pool.owed.checked_add(p.profit).ok_or(ProgramError::ArithmeticOverflow)?;
        p.claim = sequence;
    }
    if loss > 0 {
        let cash_before = token_account(vault, pool_ai.key, &USDC)?.amount;
        let bonus = loss.min(pool.owed.saturating_sub(cash_before));
        p.reward = loss + bonus;
        pool.reward_budget = pool.reward_budget.checked_add((loss - bonus) / 5).ok_or(ProgramError::ArithmeticOverflow)?;
        let (reward_key, _) = Pubkey::find_program_address(&[b"reward", pool_ai.key.as_ref()], program);
        require(reward.key == &reward_key && reward.owner == &spl_token::ID && token.key == &spl_token::ID, 3)?;
        token_account(rewards_to, &p.owner, reward.key)?;
        let (_, bump) = Pubkey::find_program_address(&[b"pool", pool.authority.as_ref()], program);
        let auth: &[&[u8]] = &[b"pool", pool.authority.as_ref(), &[bump]];
        invoke_signed(
            &spl_token::instruction::mint_to(token.key, reward.key, rewards_to.key, pool_ai.key, &[], p.reward)?,
            &[reward.clone(), rewards_to.clone(), pool_ai.clone(), token.clone()], &[auth],
        )?;
    }
    return_margin(program, position, &p, escrow, destination, vault, token, loss)?;
    pool.commitment = pool.commitment.checked_sub(p.max_profit()).ok_or(ProgramError::ArithmeticOverflow)?;
    save(pool_ai, &pool)?;
    save(position, &p)
}

fn refund(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [pool_ai, position, escrow, destination, vault, token, quotes @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let mut pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let mut p: Position = load(position, program, POSITION_SIZE, 2)?;
    require(p.pool == *pool_ai.key && p.status == 0 && Clock::get()?.unix_timestamp > deadline(p.open_round, pool.interval), 9)?;
    require(prices(program, &p, p.open_round, quotes, true)?.is_none(), 5)?;
    p.status = 4;
    p.returned = p.margin;
    return_margin(program, position, &p, escrow, destination, vault, token, 0)?;
    pool.commitment = pool.commitment.checked_sub(p.max_profit()).ok_or(ProgramError::ArithmeticOverflow)?;
    save(pool_ai, &pool)?;
    save(position, &p)
}

fn pay(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [pool_ai, claim_ai, vault, destination, token, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys); };
    let mut pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let mut claim: Claim = load(claim_ai, program, CLAIM_SIZE, 3)?;
    require(claim.pool == *pool_ai.key && pool.head == claim.sequence && claim.remaining > 0, 10)?;
    let cash = token_account(vault, pool_ai.key, &USDC)?.amount;
    token_account(destination, &claim.owner, &USDC)?;
    let value = cash.min(claim.remaining);
    require(value > 0, 11)?;
    let (_, bump) = Pubkey::find_program_address(&[b"pool", pool.authority.as_ref()], program);
    let auth: &[&[u8]] = &[b"pool", pool.authority.as_ref(), &[bump]];
    move_tokens(vault, destination, pool_ai, token, value, &[auth])?;
    claim.remaining -= value;
    claim.paid += value;
    pool.owed = pool.owed.checked_sub(value).ok_or(ProgramError::ArithmeticOverflow)?;
    if claim.remaining == 0 {
        pool.head = pool.head.checked_add(1).ok_or(ProgramError::ArithmeticOverflow)?;
    }
    save(claim_ai, &claim)?;
    save(pool_ai, &pool)
}

fn accrue(pool: &Pool, stake: &mut Stake) -> ProgramResult {
    let delta = pool.reward_per_unit - stake.checkpoint;
    let earned = delta.checked_mul(u128::from(stake.amount)).ok_or(ProgramError::ArithmeticOverflow)? / REWARD_SCALE;
    stake.accrued = stake.accrued.checked_add(u64::try_from(earned).map_err(|_| ProgramError::ArithmeticOverflow)?)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    stake.checkpoint = pool.reward_per_unit;
    Ok(())
}

fn stake_change(program: &Pubkey, accounts: &[AccountInfo], amount: u64, add: bool) -> ProgramResult {
    let [user, pool_ai, stake_ai, user_tokens, vault, reward_mint, token, system, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let mut pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let (mint, _) = Pubkey::find_program_address(&[b"reward", pool_ai.key.as_ref()], program);
    require(user.is_signer && amount > 0 && reward_mint.key == &mint, 12)?;
    let mut stake: Stake = if stake_ai.owner == program {
        load(stake_ai, program, STAKE_SIZE, 6)?
    } else {
        require(add, 12)?;
        create(program, user, stake_ai, system, &[b"stake", pool_ai.key.as_ref(), user.key.as_ref()], STAKE_SIZE, program)?;
        Stake { tag: 6, pool: *pool_ai.key, owner: *user.key, amount: 0, checkpoint: pool.reward_per_unit, accrued: 0 }
    };
    require(stake.owner == *user.key && stake.pool == *pool_ai.key, 12)?;
    token_account(user_tokens, user.key, &mint)?;
    token_account(vault, pool_ai.key, &mint)?;
    accrue(&pool, &mut stake)?;
    if add {
        move_tokens(user_tokens, vault, user, token, amount, &[])?;
        stake.amount = stake.amount.checked_add(amount).ok_or(ProgramError::ArithmeticOverflow)?;
        pool.total_stake = pool.total_stake.checked_add(amount).ok_or(ProgramError::ArithmeticOverflow)?;
    } else {
        require(amount <= stake.amount, 12)?;
        let (_, bump) = Pubkey::find_program_address(&[b"pool", pool.authority.as_ref()], program);
        let auth: &[&[u8]] = &[b"pool", pool.authority.as_ref(), &[bump]];
        move_tokens(vault, user_tokens, pool_ai, token, amount, &[auth])?;
        stake.amount -= amount;
        pool.total_stake -= amount;
    }
    save(stake_ai, &stake)?;
    save(pool_ai, &pool)
}

fn distribute(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [pool_ai, vault, distribution_vault, token, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys); };
    let mut pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    require(pool.owed == 0 && pool.total_stake > 0, 12)?;
    let (distribution, _) = Pubkey::find_program_address(&[b"distribution", pool_ai.key.as_ref()], program);
    token_account(distribution_vault, &distribution, &USDC)?;
    let cash = token_account(vault, pool_ai.key, &USDC)?.amount;
    let amount = cash.saturating_sub(pool.commitment).saturating_sub(CASH_BUFFER).min(pool.reward_budget);
    require(amount > 0, 11)?;
    let (_, bump) = Pubkey::find_program_address(&[b"pool", pool.authority.as_ref()], program);
    let auth: &[&[u8]] = &[b"pool", pool.authority.as_ref(), &[bump]];
    move_tokens(vault, distribution_vault, pool_ai, token, amount, &[auth])?;
    pool.reward_budget -= amount;
    pool.reward_per_unit = pool.reward_per_unit.checked_add(u128::from(amount) * REWARD_SCALE / u128::from(pool.total_stake))
        .ok_or(ProgramError::ArithmeticOverflow)?;
    save(pool_ai, &pool)
}

fn claim_rewards(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [user, pool_ai, stake_ai, distribution, vault, destination, token, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let pool: Pool = load(pool_ai, program, POOL_SIZE, 1)?;
    let mut stake: Stake = load(stake_ai, program, STAKE_SIZE, 6)?;
    require(user.is_signer && stake.owner == *user.key && stake.pool == *pool_ai.key, 12)?;
    let (address, bump) = Pubkey::find_program_address(&[b"distribution", pool_ai.key.as_ref()], program);
    require(distribution.key == &address, 12)?;
    token_account(vault, distribution.key, &USDC)?;
    token_account(destination, user.key, &USDC)?;
    accrue(&pool, &mut stake)?;
    require(stake.accrued > 0, 11)?;
    let auth: &[&[u8]] = &[b"distribution", pool_ai.key.as_ref(), &[bump]];
    move_tokens(vault, destination, distribution, token, stake.accrued, &[auth])?;
    stake.accrued = 0;
    save(stake_ai, &stake)
}

pub fn process(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let instruction = Instruction::try_from_slice(data).map_err(|_| ProgramError::InvalidInstructionData)?;
    match instruction {
        Instruction::Initialize { interval } => initialize(program, accounts, interval),
        Instruction::Open { nonce, margin, leverage, long, count, assets, weights } =>
            {
                require((1..=2).contains(&leverage), 7)?;
                open(program, accounts, nonce, margin, u16::from(leverage), long, count, assets, weights)
            }
        Instruction::OpenLeveraged { nonce, margin, leverage, long, count, assets, weights } =>
            open(program, accounts, nonce, margin, leverage, long, count, assets, weights),
        Instruction::Publish { coin, round, price, updated, liquid } => publish(program, accounts, coin, round, price, updated, liquid),
        Instruction::Activate => activate(program, accounts),
        Instruction::Close => close(program, accounts),
        Instruction::Settle => settle(program, accounts, false),
        Instruction::CheckMark => settle(program, accounts, true),
        Instruction::Pay => pay(program, accounts),
        Instruction::Refund => refund(program, accounts),
        Instruction::AdvanceClose => advance(program, accounts),
        Instruction::Stake { amount } => stake_change(program, accounts, amount, true),
        Instruction::Unstake { amount } => stake_change(program, accounts, amount, false),
        Instruction::Distribute => distribute(program, accounts),
        Instruction::ClaimRewards => claim_rewards(program, accounts),
    }
}
