'use strict';
const { UserError } = require('../utils/errors');
const { cleanName, cleanText } = require('../utils/validate');

module.exports = function createShop(ctx) {
  const { db, settings, accounts, inflation } = ctx;

  async function find(guildId, nameOrId, { includeInactive = false } = {}) {
    await accounts.ensureGuild(guildId);
    const asId = /^\d+$/.test(String(nameOrId)) ? Number(nameOrId) : -1;
    return db.get(`SELECT * FROM shop_items WHERE guild_id = ? AND (id = ? OR name = ?) ${includeInactive ? '' : 'AND active = 1'}`,
      [guildId, asId, String(nameOrId).trim()]);
  }

  async function list(guildId) {
    await accounts.ensureGuild(guildId);
    const index = await inflation.getIndex(guildId);
    const items = await db.all('SELECT * FROM shop_items WHERE guild_id = ? AND active = 1 ORDER BY price, name', [guildId]);
    return { index, items: items.map((i) => ({ ...i, price: inflation.scale(i.price, index), basePrice: i.price })) };
  }

  async function buy(guildId, userId, nameOrId, quantity = 1) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new UserError('Quantité invalide (1 à 100).');
    return db.transaction(async () => {
      const item = await find(guildId, nameOrId);
      if (!item) throw new UserError('Cet objet n\'existe pas dans la boutique.');
      const index = await inflation.getIndex(guildId);
      const unit = inflation.scale(item.price, index);
      const cost = unit * quantity;
      const stock = await db.run('UPDATE shop_items SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL AND stock >= ?', [quantity, item.id, quantity]);
      if (item.stock !== null && stock.changes === 0) throw new UserError(`Stock insuffisant (reste ${item.stock}).`);
      await accounts.adjust(guildId, userId, { wallet: -cost }, { type: 'purchase', note: `${quantity}× ${item.name}` });
      await db.run(`INSERT INTO inventory(guild_id,user_id,item_id,quantity) VALUES(?,?,?,?)
                    ON CONFLICT(guild_id,user_id,item_id) DO UPDATE SET quantity = quantity + excluded.quantity`,
      [guildId, userId, item.id, quantity]);
      return { item, quantity, unit, cost };
    });
  }

  async function sell(guildId, userId, nameOrId, quantity = 1) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new UserError('Quantité invalide (1 à 100).');
    const eco = await settings.eco(guildId);
    return db.transaction(async () => {
      const item = await find(guildId, nameOrId, { includeInactive: true });
      if (!item) throw new UserError('Objet introuvable.');
      const owned = await db.get('SELECT quantity FROM inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?', [guildId, userId, item.id]);
      if (!owned || owned.quantity < quantity) throw new UserError(`Tu n'as pas assez de **${item.name}** (tu en as ${owned?.quantity ?? 0}).`);
      const index = await inflation.getIndex(guildId);
      const unit = Math.floor((inflation.scale(item.price, index) * eco.shopSellbackPct) / 100);
      const gain = unit * quantity;
      if (owned.quantity === quantity) await db.run('DELETE FROM inventory WHERE guild_id = ? AND user_id = ? AND item_id = ?', [guildId, userId, item.id]);
      else await db.run('UPDATE inventory SET quantity = quantity - ? WHERE guild_id = ? AND user_id = ? AND item_id = ?', [quantity, guildId, userId, item.id]);
      if (item.stock !== null) await db.run('UPDATE shop_items SET stock = stock + ? WHERE id = ?', [quantity, item.id]);
      if (gain > 0) await accounts.adjust(guildId, userId, { wallet: gain }, { type: 'sale', note: `${quantity}× ${item.name}` });
      return { item, quantity, unit, gain, remaining: owned.quantity - quantity };
    });
  }

  async function inventory(guildId, userId) {
    await accounts.ensureAccount(guildId, userId);
    const index = await inflation.getIndex(guildId);
    const rows = await db.all(`SELECT i.quantity, s.* FROM inventory i JOIN shop_items s ON s.id = i.item_id
                               WHERE i.guild_id = ? AND i.user_id = ? ORDER BY s.name`, [guildId, userId]);
    const items = rows.map((r) => ({ ...r, unit: inflation.scale(r.price, index) }));
    return { items, value: items.reduce((s, r) => s + r.unit * r.quantity, 0) };
  }

  // ── Administration ──
  function checkPrice(price) {
    if (!Number.isInteger(price) || price < 0 || price > 1e12) throw new UserError('Prix invalide.');
  }

  async function add(guildId, { name, price, description = '', emoji = '📦', stock = null, roleId = null }) {
    await accounts.ensureGuild(guildId);
    checkPrice(price);
    if (stock !== null && (!Number.isInteger(stock) || stock < 0)) throw new UserError('Stock invalide.');
    const n = cleanName(name, { min: 2, max: 40, label: 'Le nom de l\'objet' });
    try {
      const id = await db.insert('INSERT INTO shop_items(guild_id,name,emoji,description,price,stock,role_id) VALUES(?,?,?,?,?,?,?)',
        [guildId, n, emoji.slice(0, 8) || '📦', cleanText(description, { max: 150 }), price, stock, roleId]);
      return db.get('SELECT * FROM shop_items WHERE id = ?', [id]);
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        // Un objet retiré (inactif) peut être recréé : on le réactive avec les nouvelles valeurs.
        const old = await db.get('SELECT * FROM shop_items WHERE guild_id = ? AND name = ?', [guildId, n]);
        if (old && !old.active) {
          await db.run('UPDATE shop_items SET active = 1, price = ?, stock = ?, description = ?, emoji = ?, role_id = ? WHERE id = ?',
            [price, stock, cleanText(description, { max: 150 }), emoji.slice(0, 8) || '📦', roleId, old.id]);
          return db.get('SELECT * FROM shop_items WHERE id = ?', [old.id]);
        }
        throw new UserError('Un objet porte déjà ce nom.');
      }
      throw err;
    }
  }

  async function edit(guildId, nameOrId, changes) {
    const item = await find(guildId, nameOrId);
    if (!item) throw new UserError('Objet introuvable.');
    const next = { ...item };
    if (changes.price !== undefined) { checkPrice(changes.price); next.price = changes.price; }
    if (changes.stock !== undefined) {
      if (changes.stock !== null && (!Number.isInteger(changes.stock) || changes.stock < 0)) throw new UserError('Stock invalide.');
      next.stock = changes.stock;
    }
    if (changes.description !== undefined) next.description = cleanText(changes.description, { max: 150 });
    if (changes.roleId !== undefined) next.role_id = changes.roleId;
    await db.run('UPDATE shop_items SET price = ?, stock = ?, description = ?, role_id = ? WHERE id = ?',
      [next.price, next.stock, next.description, next.role_id, item.id]);
    return next;
  }

  /** Retrait « doux » : l'objet disparaît de la boutique mais reste dans les inventaires. */
  async function remove(guildId, nameOrId) {
    const item = await find(guildId, nameOrId);
    if (!item) throw new UserError('Objet introuvable.');
    await db.run('UPDATE shop_items SET active = 0 WHERE id = ?', [item.id]);
    return item;
  }

  return { find, list, buy, sell, inventory, add, edit, remove };
};
