export const FEE_RATE = 0.005;
export const INITIAL_CASH = 1000;
export const money = n => Math.round((n + Number.EPSILON) * 100) / 100;
export const shares = n => Math.floor((n + 1e-9) * 10000) / 10000;
export function freshAccount() { return { version: 1, cash: INITIAL_CASH, positions: [], orders: [], realized: 0 }; }
export function bookFor(outcome) {
  const p = outcome.price;
  return {
    asks: [0.005, 0.015, 0.03, 0.05].map((d,i) => ({price: Math.min(0.99, p+d), size: [350,700,1400,2500][i]})),
    bids: [0.005, 0.015, 0.03, 0.05].map((d,i) => ({price: Math.max(0.01, p-d), size: [300,650,1300,2300][i]}))
  };
}
export function quoteBuy(outcome, budget) {
  if (!Number.isFinite(budget) || budget <= 0 || budget > 1e6) throw new Error('请输入有效金额');
  const target = budget / (1 + FEE_RATE);
  let remaining = target, qty = 0, subtotal = 0, worstPrice = 0;
  for (const level of bookFor(outcome).asks) {
    const take = Math.min(level.size, remaining / level.price);
    qty += take; subtotal += take * level.price; remaining -= take * level.price;
    if (take > 0) worstPrice = level.price;
    if (remaining < 1e-8) break;
  }
  const filled = shares(qty);
  if (!filled) throw new Error('金额过小，无法形成有效份额');
  const fee = money(subtotal * FEE_RATE);
  return { qty: filled, subtotal: money(subtotal), fee, total: money(subtotal + fee), average: subtotal/qty, worstPrice, partial: remaining > 0.01 };
}
export function quoteSell(outcome, quantity) {
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('出售份额无效');
  let remaining = quantity, subtotal = 0;
  for (const level of bookFor(outcome).bids) {
    const take = Math.min(level.size, remaining);
    subtotal += take * level.price; remaining -= take;
    if (remaining < 1e-8) break;
  }
  const fee = money(subtotal * FEE_RATE);
  return { qty: shares(quantity-remaining), subtotal: money(subtotal), fee, total: money(subtotal-fee), average: subtotal/(quantity-remaining), partial: remaining > 0.0001 };
}
export function buy(account, event, outcomeId, budget, id = crypto.randomUUID()) {
  const outcome = event.outcomes.find(o => o.id === outcomeId);
  if (!outcome) throw new Error('结果不存在');
  if (event.mode !== 'demo') throw new Error('实时行情仅供查看；模拟成交只用于演示事件');
  const quote = quoteBuy(outcome, budget);
  if (quote.partial) throw new Error('当前模拟盘口深度不足，请减小金额');
  if (quote.total > account.cash + 1e-8) throw new Error('模拟余额不足');
  const next = structuredClone(account);
  let pos = next.positions.find(p => p.eventId === event.id && p.outcomeId === outcomeId);
  if (!pos) { pos = {eventId:event.id,outcomeId,qty:0,cost:0}; next.positions.push(pos); }
  pos.qty = shares(pos.qty + quote.qty); pos.cost = money(pos.cost + quote.total);
  next.cash = money(next.cash - quote.total);
  next.orders.unshift({ id, at: new Date().toISOString(), eventId:event.id, eventTitle:event.title, outcomeId, outcomeTitle:outcome.title, side:'buy', ...quote });
  return next;
}
export function sell(account, event, outcomeId, fraction = 1, id = crypto.randomUUID()) {
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) throw new Error('出售比例无效');
  if (event.mode !== 'demo') throw new Error('实时行情不可模拟成交');
  const outcome = event.outcomes.find(o => o.id === outcomeId);
  const position = account.positions.find(p => p.eventId === event.id && p.outcomeId === outcomeId);
  if (!outcome || !position || position.qty <= 0) throw new Error('没有可出售的仓位');
  const quantity = fraction === 1 ? position.qty : shares(position.qty * fraction);
  const quote = quoteSell(outcome, quantity);
  if (quote.partial) throw new Error('当前模拟盘口深度不足，请分批出售');
  const next = structuredClone(account);
  const pos = next.positions.find(p => p.eventId === event.id && p.outcomeId === outcomeId);
  const basis = money(pos.cost * (quote.qty / pos.qty));
  pos.qty = shares(pos.qty - quote.qty); pos.cost = money(pos.cost - basis);
  next.positions = next.positions.filter(p => p.qty > 0.00001);
  next.cash = money(next.cash + quote.total);
  next.realized = money(next.realized + quote.total - basis);
  next.orders.unshift({id, at:new Date().toISOString(),eventId:event.id,eventTitle:event.title,outcomeId,outcomeTitle:outcome.title,side:'sell',...quote,realized:money(quote.total-basis)});
  return next;
}
export function scenarios(account, event, draft = null) {
  const positions = account.positions.filter(p => p.eventId === event.id);
  const cost = money(positions.reduce((s,p) => s+p.cost,0));
  return event.outcomes.map(o => {
    const qty = positions.find(p => p.outcomeId === o.id)?.qty || 0;
    const selling = draft?.side === 'sell';
    const projectedQty = qty + (draft?.outcomeId === o.id ? draft.quote.qty * (selling ? -1 : 1) : 0);
    return {id:o.id,title:o.title,color:o.color,price:o.price,qty, payout:qty,pnl:money(qty-cost),projectedPayout:projectedQty,projectedPnl:money(projectedQty-cost+(draft?.quote.total||0)*(selling ? 1 : -1))};
  });
}
export function validateAccount(raw) {
  if (!raw || raw.version !== 1 || !Number.isFinite(raw.cash) || raw.cash < 0 || raw.cash > 1e8 || !Number.isFinite(raw.realized) || !Array.isArray(raw.positions) || !Array.isArray(raw.orders) || raw.positions.length > 1000 || raw.orders.length > 10000) return false;
  return raw.positions.every(p => typeof p.eventId === 'string' && typeof p.outcomeId === 'string' && Number.isFinite(p.qty) && p.qty > 0 && Number.isFinite(p.cost) && p.cost >= 0) && raw.orders.every(o => typeof o.id === 'string' && typeof o.at === 'string' && typeof o.eventTitle === 'string' && typeof o.outcomeTitle === 'string' && ['buy','sell'].includes(o.side) && Number.isFinite(o.qty) && Number.isFinite(o.total));
}
