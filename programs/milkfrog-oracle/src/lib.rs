// MilkFrog Oracle — binary YES/NO prediction market on Solana devnet.
//
// Design (v1, deliberately simple and auditable):
// - A market is a PDA holding lamports (the pot). Users buy YES or NO shares
//   at 1 lamport = 1 share. The implied YES price (probability) is
//   total_no / (total_yes + total_no) — the pool-ratio price. This is the
//   AMM pricing signal the terminal displays; settlement is pro-rata:
//   winners split the whole pot in proportion to their winning shares.
// - resolve() is called by the market creator (the agent) with the outcome
//   determined from the CoinGecko price at expiry (the oracle).
// - claim() pays out winning shares pro-rata from the market vault.
//
// No SPL tokens, no mainnet, devnet only.

use anchor_lang::prelude::*;

declare_id!("9prY6xSYLYmkyRYEE1vTyxy6RXy7Jf6BX6eZyk48QYfP");

pub const MAX_QUESTION_LEN: usize = 128;

#[program]
pub mod milkfrog_oracle {
    use super::*;

    /// Create a binary market. `strike_price` is USD * 1_000_000 (e.g. $74.10 -> 74_100_000).
    pub fn create_market(
        ctx: Context<CreateMarket>,
        market_id: u64,
        question: String,
        strike_price: u64,
        expiry_ts: i64,
    ) -> Result<()> {
        require!(question.len() <= MAX_QUESTION_LEN, OracleError::QuestionTooLong);
        require!(question.len() > 0, OracleError::QuestionEmpty);
        require!(strike_price > 0, OracleError::BadStrike);
        let now = Clock::get()?.unix_timestamp;
        require!(expiry_ts > now, OracleError::ExpiryInPast);

        let market = &mut ctx.accounts.market;
        market.creator = ctx.accounts.creator.key();
        market.market_id = market_id;
        market.question = question;
        market.strike_price = strike_price;
        market.expiry_ts = expiry_ts;
        market.resolved = false;
        market.outcome_yes = false;
        market.total_yes = 0;
        market.total_no = 0;
        market.bump = ctx.bumps.market;
        Ok(())
    }

    /// Buy YES shares: 1 lamport = 1 share. Market must be open (not resolved, not expired).
    pub fn buy_yes(ctx: Context<Trade>, amount: u64) -> Result<()> {
        buy(ctx, amount, true)
    }

    /// Buy NO shares: 1 lamport = 1 share.
    pub fn buy_no(ctx: Context<Trade>, amount: u64) -> Result<()> {
        buy(ctx, amount, false)
    }

    /// Creator resolves the market with the outcome (true = YES won).
    pub fn resolve(ctx: Context<Resolve>, yes_won: bool) -> Result<()> {
        let market = &mut ctx.accounts.market;
        require!(!market.resolved, OracleError::AlreadyResolved);
        require_keys_eq!(market.creator, ctx.accounts.creator.key(), OracleError::NotCreator);
        market.resolved = true;
        market.outcome_yes = yes_won;
        Ok(())
    }

    /// Claim winnings pro-rata. Winners split the whole vault by winning shares.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let market = &ctx.accounts.market;
        let position = &mut ctx.accounts.position;
        require!(market.resolved, OracleError::NotResolveded);
        require!(!position.claimed, OracleError::AlreadyClaimed);
        require_keys_eq!(position.owner, ctx.accounts.user.key(), OracleError::NotPositionOwner);

        let winning_shares = if market.outcome_yes { position.yes_shares } else { position.no_shares };
        require!(winning_shares > 0, OracleError::NoWinningShares);
        let total_winning = if market.outcome_yes { market.total_yes } else { market.total_no };
        require!(total_winning > 0, OracleError::NoWinningShares);

        let vault_lamports = ctx.accounts.market.to_account_info().lamports();
        // Rent-exempt minimum stays in the market account; pay out the rest pro-rata.
        let rent = Rent::get()?.minimum_balance(Market::SIZE);
        let distributable = vault_lamports.saturating_sub(rent);
        let payout = (winning_shares as u128)
            .checked_mul(distributable as u128)
            .and_then(|v| v.checked_div(total_winning as u128))
            .ok_or(OracleError::MathOverflow)? as u64;

        position.claimed = true;

        if payout > 0 {
            **ctx.accounts.market.to_account_info().try_borrow_mut_lamports()? -= payout;
            **ctx.accounts.user.to_account_info().try_borrow_mut_lamports()? += payout;
        }
        Ok(())
    }
}

fn buy(ctx: Context<Trade>, amount: u64, is_yes: bool) -> Result<()> {
    require!(amount > 0, OracleError::BadAmount);
    // Capture keys/bump before any mutable borrow (avoids borrow conflicts).
    let market_key = ctx.accounts.market.key();
    let user_key = ctx.accounts.user.key();
    let position_bump = ctx.bumps.position;
    {
        let market = &ctx.accounts.market;
        require!(!market.resolved, OracleError::AlreadyResolved);
        let now = Clock::get()?.unix_timestamp;
        require!(now < market.expiry_ts, OracleError::MarketExpired);
    }

    // Move lamports user -> market vault via System Program CPI.
    let cpi_ctx = CpiContext::new(
        ctx.accounts.system_program.to_account_info(),
        anchor_lang::system_program::Transfer {
            from: ctx.accounts.user.to_account_info(),
            to: ctx.accounts.market.to_account_info(),
        },
    );
    anchor_lang::system_program::transfer(cpi_ctx, amount)?;

    let market = &mut ctx.accounts.market;
    let position = &mut ctx.accounts.position;
    // init_if_needed zero-fills a fresh position; stamp its identity every trade (idempotent).
    position.market = market_key;
    position.owner = user_key;
    position.bump = position_bump;
    if is_yes {
        position.yes_shares = position.yes_shares.checked_add(amount).ok_or(OracleError::MathOverflow)?;
        market.total_yes = market.total_yes.checked_add(amount).ok_or(OracleError::MathOverflow)?;
    } else {
        position.no_shares = position.no_shares.checked_add(amount).ok_or(OracleError::MathOverflow)?;
        market.total_no = market.total_no.checked_add(amount).ok_or(OracleError::MathOverflow)?;
    }
    Ok(())
}

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct CreateMarket<'info> {
    #[account(
        init,
        payer = creator,
        space = Market::SIZE,
        seeds = [b"market", creator.key().as_ref(), market_id.to_le_bytes().as_ref()],
        bump
    )]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Trade<'info> {
    #[account(mut, seeds = [b"market", market.creator.as_ref(), market.market_id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        init_if_needed,
        payer = user,
        space = Position::SIZE,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    #[account(mut, seeds = [b"market", market.creator.as_ref(), market.market_id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub creator: Signer<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut, seeds = [b"market", market.creator.as_ref(), market.market_id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump = position.bump
    )]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub user: Signer<'info>,
}

#[account]
pub struct Market {
    pub creator: Pubkey,
    pub market_id: u64,
    pub question: String,
    pub strike_price: u64, // USD * 1_000_000
    pub expiry_ts: i64,
    pub resolved: bool,
    pub outcome_yes: bool,
    pub total_yes: u64,
    pub total_no: u64,
    pub bump: u8,
}

impl Market {
    pub const SIZE: usize = 8 + 32 + 8 + (4 + MAX_QUESTION_LEN) + 8 + 8 + 1 + 1 + 8 + 8 + 1;
}

#[account]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub yes_shares: u64,
    pub no_shares: u64,
    pub claimed: bool,
    pub bump: u8,
}

impl Position {
    pub const SIZE: usize = 8 + 32 + 32 + 8 + 8 + 1 + 1;
}

#[error_code]
pub enum OracleError {
    #[msg("question longer than 128 chars")]
    QuestionTooLong,
    #[msg("question is empty")]
    QuestionEmpty,
    #[msg("strike price must be > 0")]
    BadStrike,
    #[msg("expiry must be in the future")]
    ExpiryInPast,
    #[msg("market already resolved")]
    AlreadyResolved,
    #[msg("market expired")]
    MarketExpired,
    #[msg("market not resolved yet")]
    NotResolveded,
    #[msg("only the market creator can resolve")]
    NotCreator,
    #[msg("amount must be > 0")]
    BadAmount,
    #[msg("position has no winning shares")]
    NoWinningShares,
    #[msg("already claimed")]
    AlreadyClaimed,
    #[msg("not the position owner")]
    NotPositionOwner,
    #[msg("math overflow")]
    MathOverflow,
}
