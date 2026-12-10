'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeCtx, G, A, B, C, H, DAY } = require('./helpers/ctx');

const totalMoney = async (ctx) => {
  const u = await ctx.db.get('SELECT SUM(wallet+bank) AS s FROM users');
  const c = await ctx.db.get('SELECT COALESCE(SUM(treasury),0) AS s FROM companies');
  const g = await ctx.db.get('SELECT COALESCE(SUM(treasury),0) AS s FROM guild_state');
  return u.s + c.s + g.s;
};

test('compte : création avec argent de départ + données par défaut', async () => {
  const ctx = await makeCtx();
  const acc = await ctx.accounts.getAccount(G, A);
  assert.equal(acc.wallet, 1000);
  assert.ok((await ctx.jobs.list(G)).length >= 5);
  assert.ok((await ctx.shop.list(G)).items.length >= 4);
  await ctx.accounts.getAccount(G, B); // ne re-sème pas
  assert.equal((await ctx.jobs.list(G)).length, 5);
});

test('dépôt / retrait / "tout"', async () => {
  const ctx = await makeCtx();
  await ctx.accounts.deposit(G, A, 400);
  let acc = await ctx.accounts.getAccount(G, A);
  assert.deepEqual([acc.wallet, acc.bank], [600, 400]);
  await ctx.accounts.deposit(G, A, null);
  await ctx.accounts.withdraw(G, A, 250);
  acc = await ctx.accounts.getAccount(G, A);
  assert.deepEqual([acc.wallet, acc.bank], [250, 750]);
  await assert.rejects(ctx.accounts.withdraw(G, A, 9999), /pas assez/);
  await assert.rejects(ctx.accounts.deposit(G, A, -5), /au moins/);
  await assert.rejects(ctx.accounts.deposit(G, A, 1.5), /entier/);
});

test('virement : taxe, trésor, historique, conservation de la monnaie', async () => {
  const ctx = await makeCtx();
  await ctx.accounts.getAccount(G, A); await ctx.accounts.getAccount(G, B);
  const before = await totalMoney(ctx);
  const r = await ctx.accounts.transfer(G, A, B, 500);
  assert.deepEqual([r.tax, r.net], [10, 490]);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, 500);
  assert.equal((await ctx.accounts.getAccount(G, B)).wallet, 1490);
  assert.equal(await totalMoney(ctx), before);
  const h = await ctx.accounts.history(G, A);
  assert.equal(h.rows[0].type, 'transfer_out');
  await assert.rejects(ctx.accounts.transfer(G, A, A, 5), /toi-même/);
  await assert.rejects(ctx.accounts.transfer(G, A, B, 99999), /pas assez/);
});

test('virement : limite journalière et fenêtre glissante', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.transferDailyLimit', '600');
  await ctx.accounts.transfer(G, A, B, 500);
  await assert.rejects(ctx.accounts.transfer(G, A, B, 200), /Limite/);
  ctx.advance(DAY + 1);
  await ctx.accounts.transfer(G, A, B, 200);
});

test('récompenses : cooldown, série, taxe', async () => {
  const ctx = await makeCtx();
  const r1 = await ctx.rewards.claim(G, A, 'daily');
  assert.equal(r1.net, 250);
  await assert.rejects(ctx.rewards.claim(G, A, 'daily'), (e) => e.code === 'COOLDOWN');
  ctx.advance(DAY);
  const r2 = await ctx.rewards.claim(G, A, 'daily');
  assert.deepEqual([r2.streak, r2.bonus], [2, 12]); // 5 % de 250
  ctx.advance(3 * DAY); // série rompue
  assert.equal((await ctx.rewards.claim(G, A, 'daily')).streak, 1);
  await ctx.settings.set(G, 'economy.incomeTaxPct', '10');
  const w = await ctx.rewards.claim(G, A, 'weekly');
  assert.deepEqual([w.gross, w.tax, w.net], [1500, 150, 1350]);
  await assert.rejects(ctx.rewards.claim(G, A, 'weekly'), /dans/);
  ctx.advance(7 * DAY);
  await ctx.rewards.claim(G, A, 'weekly');
  await ctx.rewards.claim(G, A, 'monthly');
});

test('travail : métier requis, cooldown, progression, taxe', async () => {
  const ctx = await makeCtx();
  await assert.rejects(ctx.jobs.work(G, A), /pas de métier/);
  await assert.rejects(ctx.jobs.apply(G, A, 'Développeur'), /missions/);
  await ctx.jobs.apply(G, A, 'Livreur');
  const w = await ctx.jobs.work(G, A);
  assert.ok(w.gross >= 80 && w.gross <= 160);
  await assert.rejects(ctx.jobs.work(G, A), (e) => e.code === 'COOLDOWN');
  for (let i = 0; i < 5; i += 1) { ctx.advance(H + 1); await ctx.jobs.work(G, A); }
  assert.equal((await ctx.accounts.getAccount(G, A)).works_count, 6);
  await ctx.jobs.apply(G, A, 'Caissier');
  await ctx.jobs.quit(G, A);
  await assert.rejects(ctx.jobs.quit(G, A), /pas de métier/);
});

test('boutique : achat, stock, revente, inflation', async () => {
  const ctx = await makeCtx();
  const buy = await ctx.shop.buy(G, A, 'Café', 4);
  assert.equal(buy.cost, 100);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, 900);
  assert.equal((await ctx.shop.inventory(G, A)).items[0].quantity, 4);
  await assert.rejects(ctx.shop.buy(G, A, 'Montre en or', 1), /pas assez/);
  const sell = await ctx.shop.sell(G, A, 'Café', 2);
  assert.equal(sell.gain, 2 * Math.floor(25 * 0.5));
  await assert.rejects(ctx.shop.sell(G, A, 'Café', 5), /pas assez/);
  await ctx.inflation.setIndex(G, 2);
  assert.equal((await ctx.shop.buy(G, A, 'Café', 1)).unit, 50);
  // stock limité : le rejet doit annuler le paiement
  await ctx.settings.set(G, 'economy.startingWallet', '10000000');
  await ctx.accounts.getAccount(G, B);
  await assert.rejects(ctx.shop.buy(G, B, 'Trophée', 51), /Stock/);
  assert.equal((await ctx.accounts.getAccount(G, B)).wallet, 10000000);
  await ctx.shop.buy(G, B, 'Trophée', 50);
  await assert.rejects(ctx.shop.buy(G, B, 'Trophée', 1), /Stock/);
});

test('boutique : concurrence sur le dernier exemplaire', async () => {
  const ctx = await makeCtx();
  await ctx.shop.add(G, { name: 'Rareté', price: 10, stock: 1 });
  await ctx.accounts.getAccount(G, A); await ctx.accounts.getAccount(G, B);
  const res = await Promise.allSettled([ctx.shop.buy(G, A, 'Rareté'), ctx.shop.buy(G, B, 'Rareté')]);
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1);
});

test('boutique : retrait doux conserve les inventaires', async () => {
  const ctx = await makeCtx();
  await ctx.shop.buy(G, A, 'Café', 1);
  await ctx.shop.remove(G, 'Café');
  assert.ok(!(await ctx.shop.list(G)).items.some((i) => i.name === 'Café'));
  assert.equal((await ctx.shop.inventory(G, A)).items.length, 1);
  await assert.rejects(ctx.shop.buy(G, A, 'Café'), /n'existe pas/);
});

test('prêts : plafond, un seul prêt, remboursement, intérêts', async () => {
  const ctx = await makeCtx();
  await assert.rejects(ctx.loans.take(G, A, 999999), /dépasser/);
  const loan = await ctx.loans.take(G, A, 2000);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, 3000);
  await assert.rejects(ctx.loans.take(G, A, 100), /déjà un prêt/);
  await ctx.accounts.transfer(G, A, B, 100); // virement autorisé par défaut
  await ctx.settings.set(G, 'economy.blockTransferWhileIndebted', 'oui');
  await assert.rejects(ctx.accounts.transfer(G, A, B, 100), /prêt en cours/);
  ctx.advance(DAY);
  await ctx.scheduler.runGuild(G);
  assert.equal((await ctx.loans.current(G, A)).balance, 2020);
  const r = await ctx.loans.repay(G, A, 20);
  assert.equal(r.left, 2000);
  const full = await ctx.loans.repay(G, A, null);
  assert.ok(full.closed);
  assert.equal(await ctx.loans.current(G, A), undefined);
  assert.ok(loan.id);
});

test('prêts : saisie liquide → banque → objets, puis défaut', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '1500');
  await ctx.shop.buy(G, A, 'Smartphone', 1); // wallet 300, saisie à 50 % = 600
  await ctx.loans.take(G, A, 1000);
  await ctx.accounts.adjust(G, A, { wallet: -1300 }, { type: 'purchase' }); // tout dépensé
  ctx.advance(8 * DAY);
  const [s] = await ctx.loans.processOverdue(G);
  assert.equal(s.items[0].name, 'Smartphone');
  assert.equal(s.remaining, 400);
  assert.equal((await ctx.shop.inventory(G, A)).items.length, 0);
  const loan = await ctx.db.get('SELECT * FROM loans WHERE user_id = ?', [A]);
  assert.deepEqual([loan.status, loan.balance], ['defaulted', 400]);
  await assert.rejects(ctx.loans.take(G, A, 100), /déjà un prêt/);
});

test('prêts : saisie couverte par le liquide, monnaie rendue', async () => {
  const ctx = await makeCtx();
  await ctx.loans.take(G, A, 500);
  await ctx.accounts.deposit(G, A, 1200); // 1500 - 1200 = 300 liquide, 1200 banque
  ctx.advance(8 * DAY);
  const [s] = await ctx.loans.processOverdue(G);
  assert.deepEqual([s.wallet, s.bank, s.remaining], [300, 200, 0]);
  assert.equal((await ctx.db.get('SELECT status FROM loans')).status, 'repaid');
});

test('faillite personnelle : conditions et effets', async () => {
  const ctx = await makeCtx();
  await assert.rejects(ctx.bankruptcy.declare(G, A), /aucune dette/);
  await ctx.loans.take(G, A, 1000);
  await assert.rejects(ctx.bankruptcy.declare(G, A), /encore payer/);
  await ctx.accounts.adjust(G, A, { wallet: -1900 }, { type: 'purchase' }); // reste 100, dette 1000
  await ctx.jobs.apply(G, A, 'Livreur');
  const r = await ctx.bankruptcy.declare(G, A);
  assert.equal(r.clearedDebt, 1000);
  const acc = await ctx.accounts.getAccount(G, A);
  assert.deepEqual([acc.wallet, acc.bank, acc.job_id], [0, 0, null]);
  await assert.rejects(ctx.loans.take(G, A, 100), /faillite/);
  await assert.rejects(ctx.companies.create(G, A, { name: 'Test Co' }), /faillite/);
  ctx.advance(8 * DAY);
  await ctx.accounts.adjust(G, A, { wallet: 500 }, { type: 'admin_give' });
  await ctx.loans.take(G, A, 100);
});

test('entreprises : création, nom unique, dépôt, retrait, embauche', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '100000');
  const c = await ctx.companies.create(G, A, { name: 'Acme Corp', description: 'Tout pour tous' });
  assert.equal(c.cost, 25000);
  assert.equal((await ctx.accounts.getAccount(G, A)).wallet, 75000);
  await assert.rejects(ctx.companies.create(G, B, { name: 'acme corp' }), /déjà ce nom/);
  await assert.rejects(ctx.companies.create(G, A, { name: 'Autre' }), /déjà 1/);
  await assert.rejects(ctx.companies.create(G, B, { name: '<b>' }), /autorisés|entre/);
  await ctx.companies.deposit(G, A, 'Acme Corp', 20000);
  await assert.rejects(ctx.companies.withdraw(G, B, 'Acme Corp', 1), /ne t'appartient pas/);
  await ctx.companies.withdraw(G, A, 'Acme Corp', 5000);
  await ctx.companies.hire(G, A, null, B, 1000);
  await assert.rejects(ctx.companies.hire(G, A, null, B, 1000), /déjà/);
  await assert.rejects(ctx.companies.hire(G, A, null, C, 999999), /dépasser/);
  const info = await ctx.companies.info(G, 'Acme Corp');
  assert.equal(info.company.treasury, 15000);
  assert.equal(info.payroll, 1000);
});

test('entreprises : revenu sur le travail des employés', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '100000');
  await ctx.companies.create(G, A, { name: 'Acme' });
  await ctx.companies.hire(G, A, null, B, 100);
  await ctx.jobs.apply(G, B, 'Livreur');
  const w = await ctx.jobs.work(G, B);
  assert.equal(w.companyRevenue, Math.floor(w.gross * 0.1));
  assert.equal((await ctx.companies.get(G, 'Acme')).treasury, w.companyRevenue);
});

test('salaires automatiques, impayés puis faillite, conservation de la monnaie', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '100000');
  await ctx.companies.create(G, A, { name: 'Acme' });
  await ctx.companies.deposit(G, A, null, 2500);
  await ctx.companies.hire(G, A, null, B, 1000);
  await ctx.settings.set(G, 'economy.incomeTaxPct', '10');
  const before = await totalMoney(ctx);
  ctx.advance(DAY + 1);
  await ctx.scheduler.runGuild(G);
  assert.equal((await ctx.accounts.getAccount(G, B)).bank, 900);
  assert.equal((await ctx.companies.get(G, 'Acme')).treasury, 1500);
  // 2e versement OK (1500 -> 500), puis 3 impayés consécutifs => faillite
  ctx.advance(DAY + 1); await ctx.scheduler.runGuild(G);
  assert.equal((await ctx.companies.get(G, 'Acme')).treasury, 500);
  for (let i = 0; i < 3; i += 1) { ctx.advance(DAY + 1); await ctx.scheduler.runGuild(G); }
  const c = await ctx.companies.get(G, 'Acme');
  assert.deepEqual([c.status, c.treasury], ['bankrupt', 0]);
  assert.equal((await ctx.companies.employees(c.id)).length, 0);
  assert.equal((await ctx.accounts.getAccount(G, A)).bankrupt_until > ctx.now(), true);
  assert.ok(await totalMoney(ctx) >= before - 0); // aucune création/perte hors intérêts
});

test('entreprises : dissolution rembourse la trésorerie', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingWallet', '100000');
  await ctx.companies.create(G, A, { name: 'Acme' });
  await ctx.companies.deposit(G, A, null, 3000);
  const r = await ctx.companies.dissolve(G, A, null);
  assert.equal(r.refunded, 3000);
  assert.equal((await ctx.accounts.getAccount(G, A)).bank, 3000);
});

test('intérêts bancaires : plafonnés, journalisés, une fois par jour', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.startingBank', '5000');
  await ctx.accounts.getAccount(G, A);
  await ctx.scheduler.runGuild(G);
  assert.equal((await ctx.accounts.getAccount(G, A)).bank, 5000); // pas encore 24 h
  ctx.advance(DAY + 1);
  await ctx.scheduler.runGuild(G);
  assert.equal((await ctx.accounts.getAccount(G, A)).bank, 5005); // 0,1 %
  await ctx.scheduler.runGuild(G);
  assert.equal((await ctx.accounts.getAccount(G, A)).bank, 5005);
  assert.equal((await ctx.db.get(`SELECT COUNT(*) AS c FROM transactions WHERE type = 'interest'`)).c, 1);
});

test('inflation auto : bornée par la variation journalière', async () => {
  const ctx = await makeCtx();
  await ctx.settings.set(G, 'economy.inflationMode', 'auto');
  await ctx.settings.set(G, 'economy.inflationTargetPerMember', '100');
  await ctx.accounts.getAccount(G, A); // 1000 par membre >> cible
  assert.equal(await ctx.inflation.runAuto(G), null); // trop tôt
  ctx.advance(DAY + 1);
  const r = await ctx.inflation.runAuto(G);
  assert.equal(r.to, 1.02);
  await assert.rejects(ctx.inflation.setIndex(G, 99), /compris/);
});

test('classement et richesse du serveur', async () => {
  const ctx = await makeCtx();
  await ctx.accounts.adjust(G, B, { wallet: 5000 }, { type: 'admin_give' });
  await ctx.accounts.getAccount(G, A);
  const lb = await ctx.leaderboard.richest(G);
  assert.deepEqual(lb.rows.map((r) => r.user_id), [B, A]);
  assert.equal(await ctx.leaderboard.rankOf(G, A), 2);
  assert.equal((await ctx.leaderboard.serverWealth(G)).total, 7000);
});
