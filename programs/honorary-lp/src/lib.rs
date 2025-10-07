use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_interface::{Mint, TokenAccount, TokenInterface},
};
use cp_amm::{
    self,
    program::CpAmm,
    state::{Pool, Position},
};

declare_id!("FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz");

#[program]
pub mod honorary_lp {
    use super::*;

    pub fn create_honorary_position(ctx: Context<CreateHonoraryPosition>) -> Result<()> {
        let pool_key = ctx.accounts.pool.key();

        let seeds = &[
            b"honorary".as_ref(),
            pool_key.as_ref(),
            &[ctx.bumps.authority_pda],
        ];
        let signer = &[&seeds[..]];

        let cpi_accounts = cp_amm::cpi::accounts::CreatePositionCtx {
            owner: ctx.accounts.authority_pda.to_account_info(),
            position_nft_mint: ctx.accounts.position_mint.to_account_info(),
            position_nft_account: ctx.accounts.position_token_account.to_account_info(),
            pool: ctx.accounts.pool.to_account_info(),
            position: ctx.accounts.position.to_account_info(),
            pool_authority: ctx.accounts.pool_authority.to_account_info(),
            payer: ctx.accounts.payer.to_account_info(),
            token_program: ctx.accounts.token_program.to_account_info(),
            system_program: ctx.accounts.system_program.to_account_info(),
            event_authority: ctx.accounts.cp_amm_program.to_account_info(),
            program: ctx.accounts.cp_amm_program.to_account_info(),
        };

        let cpi_program = ctx.accounts.cp_amm_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer);

        cp_amm::cpi::create_position(cpi_ctx)?;

        Ok(())
    }
}

#[derive(Accounts)]
pub struct CreateHonoraryPosition<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(seeds = [b"honorary", pool.key().as_ref()], bump)]
    pub authority_pda: SystemAccount<'info>,

    #[account(mut)]
    pub pool: AccountLoader<'info, Pool>,

    #[account(
        init,
        seeds = [
            cp_amm::constants::seeds::POSITION_PREFIX.as_ref(),
            position_mint.key().as_ref()
        ],
        bump,
        payer = payer,
        space = 8 + Position::INIT_SPACE
    )]
    pub position: AccountLoader<'info, Position>,

    /// CHECK: pool authority
    #[account(address = cp_amm::const_pda::pool_authority::ID)]
    pub pool_authority: UncheckedAccount<'info>,

    #[account(
        init,
        signer,
        payer = payer,
        mint::token_program = token_program,
        mint::decimals = 0,
        mint::authority = pool_authority,
        mint::freeze_authority = pool,
        extensions::metadata_pointer::authority = pool_authority,
        extensions::metadata_pointer::metadata_address = position_mint,
        extensions::close_authority::authority = pool_authority,
    )]
    pub position_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init,
        seeds = [cp_amm::constants::seeds::POSITION_NFT_ACCOUNT_PREFIX.as_ref(), position_mint.key().as_ref()],
        token::mint = position_mint,
        token::authority = authority_pda,
        token::token_program = token_program,
        payer = payer,
        bump,
    )]
    pub position_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,

    #[account(address = cp_amm::ID)]
    pub cp_amm_program: Program<'info, CpAmm>,
}
