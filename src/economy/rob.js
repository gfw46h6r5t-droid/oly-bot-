'use strict';
const { UserError } = require('../utils/errors');

/** Vol entre joueurs : seul l'argent liquide peut être volé ; un voleur pris paie une amende. */
module.exports = function createRob(ctx) {
  const { db, settings, accounts } = ctx;
  const rng = () => (ctx.robRng ?? Math.random)();

  async function rob(guildId, robberId, targetId) {
    const eco = await settings.eco(guildId);
    if (!eco.robEnabled) throw new UserError('Le vol est désactivé sur ce serveur.');
    if (robberId === targetId) throw new UserError('Tu ne peux pas te voler toi-même.');
    return db.transaction(async () => {
      const now = ctx.now();
      const robber = await accounts.ensureAccount(guildId, robberId);
      const target = await accounts.ensureAccount(guildId, targetId);
      const cd = eco.robCooldownMin * 60_000;
      if (robber.bankrupt_until > now) throw new UserError('Tu es en faillite : impossible de tenter un vol pour le moment.');
      if (robber.last_rob_at && now - robber.last_rob_at < cd) {
        throw new UserError(`Tu dois te faire oublier : prochain vol possible <t:${Math.ceil((robber.last_rob_at + cd) / 1000)}:R>.`);
      }
      if (robber.wallet + robber.bank < eco.robMinRobberBalance) {
        throw new UserError(`Il te faut au moins ${eco.robMinRobberBalance} ${eco.currencySymbol} (liquide + banque) pour tenter un vol : de quoi payer l'amende si tu te fais prendre.`);
      }
      const shield = eco.robShieldMin * 60_000;
      if (target.robbed_at && now - target.robbed_at < shield) {
        throw new UserError(`<@${targetId}> vient déjà de se faire voler. Réessaie <t:${Math.ceil((target.robbed_at + shield) / 1000)}:R>.`);
      }
      if (target.wallet < eco.robMinTargetWallet) {
        throw new UserError(`<@${targetId}> a moins de ${eco.robMinTargetWallet} ${eco.currencySymbol} en liquide : rien à voler (l'argent en banque est protégé).`);
      }
      await db.run('UPDATE users SET last_rob_at = ? WHERE guild_id = ? AND user_id = ?', [now, guildId, robberId]);
      const nextAt = now + cd;
      const chance = eco.robSuccessPct;

      if (rng() * 100 < chance) {
        const lo = Math.min(eco.robMinPct, eco.robMaxPct);
        const hi = Math.max(eco.robMinPct, eco.robMaxPct);
        const pct = lo + rng() * (hi - lo);
        let amount = Math.max(1, Math.floor((target.wallet * pct) / 100));
        if (eco.robMaxAmount > 0) amount = Math.min(amount, eco.robMaxAmount);
        await accounts.adjust(guildId, targetId, { wallet: -amount }, { type: 'rob_victim', note: 'Volé', counterpartyId: robberId });
        await accounts.adjust(guildId, robberId, { wallet: amount }, { type: 'rob_gain', note: 'Vol réussi', counterpartyId: targetId });
        await db.run('UPDATE users SET robbed_at = ? WHERE guild_id = ? AND user_id = ?', [now, guildId, targetId]);
        return { success: true, amount, pct, chance, nextAt };
      }

      // Pris sur le fait : amende prélevée sur le liquide puis la banque, jamais en dessous de zéro.
      const due = Math.max(eco.robMinFine, Math.floor(((robber.wallet + robber.bank) * eco.robFinePct) / 100));
      const fromWallet = Math.min(robber.wallet, due);
      const fromBank = Math.min(robber.bank, due - fromWallet);
      const fine = fromWallet + fromBank;
      if (fine > 0) {
        await accounts.adjust(guildId, robberId, { wallet: -fromWallet, bank: -fromBank }, { type: 'rob_fine', note: 'Amende pour tentative de vol', counterpartyId: targetId });
        if (eco.robFineToVictim) await accounts.adjust(guildId, targetId, { wallet: fine }, { type: 'rob_compensation', note: 'Dédommagement', counterpartyId: robberId });
        else await accounts.addTreasury(guildId, fine);
      }
      return { success: false, fine, toVictim: eco.robFineToVictim, chance, nextAt };
    });
  }

  return { rob };
};
