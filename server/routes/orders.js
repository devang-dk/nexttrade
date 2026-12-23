// =====================================================================
// routes/orders.js - Order Management
// =====================================================================

const express = require('express');
const Order = require('../models/Order');
const Portfolio = require('../models/Portfolio');
const User = require('../models/User');
const { protect } = require('../middleware/auth');

const router = express.Router();

// Regular-session rules used to enforce trading availability server-side.
// Never rely on the browser badge alone: a client can bypass disabled controls.
const EXCHANGE_HOURS = {
  us: { timezone: 'America/New_York', open: 9 * 60 + 30, close: 16 * 60, label: 'NYSE / NASDAQ' },
  in: { timezone: 'Asia/Kolkata',     open: 9 * 60 + 15, close: 15 * 60 + 30, label: 'NSE India' },
  uk: { timezone: 'Europe/London',    open: 8 * 60, close: 16 * 60 + 30, label: 'London Stock Exchange' },
  de: { timezone: 'Europe/Berlin',    open: 9 * 60, close: 17 * 60 + 30, label: 'Frankfurt Exchange' },
  jp: { timezone: 'Asia/Tokyo',       open: 9 * 60, close: 15 * 60 + 30, label: 'Tokyo Stock Exchange' },
  hk: { timezone: 'Asia/Hong_Kong',   open: 9 * 60 + 30, close: 16 * 60, label: 'Hong Kong Exchange' },
};

function marketForSymbol(symbol) {
  const normalized = String(symbol || '').toUpperCase();
  if (normalized.endsWith('.NS')) return 'in';
  if (normalized.endsWith('.L'))  return 'uk';
  if (normalized.endsWith('.DE')) return 'de';
  if (normalized.endsWith('.T'))  return 'jp';
  if (normalized.endsWith('.HK')) return 'hk';
  return 'us';
}

function isRegularSessionOpen(symbol, now = new Date()) {
  const market = marketForSymbol(symbol);
  const cfg = EXCHANGE_HOURS[market];
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: cfg.timezone,
    weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const value = type => parts.find(part => part.type === type)?.value;
  const weekday = value('weekday');
  const minutes = Number(value('hour')) * 60 + Number(value('minute'));
  const isWeekend = weekday === 'Sat' || weekday === 'Sun';

  return {
    isOpen: !isWeekend && minutes >= cfg.open && minutes < cfg.close,
    market,
    label: cfg.label,
  };
}

function requireOpenMarket(req, res, next) {
  if (!req.body?.symbol) return next(); // Let the route return its normal validation error.
  const status = isRegularSessionOpen(req.body.symbol);
  if (!status.isOpen) {
    return res.status(403).json({
      message: `${status.label} is closed. Buy and sell orders are available during regular market hours only.`,
      code: 'MARKET_CLOSED',
      market: status.market,
    });
  }
  next();
}

// Expire every outstanding limit/stop order for an exchange as soon as its
// regular session ends. The status condition prevents a manual cancellation
// race from overwriting an already-updated order.
async function cancelClosedMarketPendingOrders() {
  const pendingOrders = await Order.find({ status: 'PENDING' }).select('_id symbol');
  const closedOrderIds = pendingOrders
    .filter(order => !isRegularSessionOpen(order.symbol).isOpen)
    .map(order => order._id);

  if (closedOrderIds.length === 0) return 0;
  const result = await Order.updateMany(
    { _id: { $in: closedOrderIds }, status: 'PENDING' },
    { $set: { status: 'CANCELLED' } }
  );
  return result.modifiedCount || 0;
}

// ===== POST /api/orders/buy =====
router.post('/buy', protect, requireOpenMarket, async (req, res) => {
  try {
    const { symbol, shares, price, orderType = 'market' } = req.body;

    if (!symbol || !shares || !price) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    if (!['market', 'limit', 'stop'].includes(orderType)) {
      return res.status(400).json({ message: 'Invalid order type' });
    }

    const total = shares * price;
    const user = await User.findById(req.user._id);

    let order;
    if (orderType === 'market') {
      // Check balance
      if (user.balance < total) {
        return res.status(400).json({ message: 'Insufficient balance' });
      }

      // Deduct balance
      user.balance -= total;
      await user.save();

      // Create filled order
      order = await Order.create({
        userId: req.user._id,
        symbol,
        type: 'BUY',
        orderType,
        shares,
        price,
        total,
        status: 'FILLED',
      });

      // Update or create portfolio
      const holding = await Portfolio.findOne({ userId: req.user._id, symbol });
      if (holding) {
        const newShares = holding.shares + shares;
        const newCost = holding.shares * holding.avgPrice + total;
        holding.avgPrice = newCost / newShares;
        holding.shares = newShares;
        await holding.save();
      } else {
        await Portfolio.create({
          userId: req.user._id,
          symbol,
          shares,
          avgPrice: price,
        });
      }
    } else {
      // Non-market orders are placed as pending.
      order = await Order.create({
        userId: req.user._id,
        symbol,
        type: 'BUY',
        orderType,
        shares,
        price,
        total,
        status: 'PENDING',
      });
    }

    res.status(201).json({
      success: true,
      order: order.toObject(),
      balance: user.balance,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ===== POST /api/orders/sell =====
router.post('/sell', protect, requireOpenMarket, async (req, res) => {
  try {
    const { symbol, shares, price, orderType = 'market' } = req.body;

    if (!['market', 'limit', 'stop'].includes(orderType)) {
      return res.status(400).json({ message: 'Invalid order type' });
    }

    // Check holding
    const holding = await Portfolio.findOne({ userId: req.user._id, symbol });
    if (!holding || holding.shares < shares) {
      return res.status(400).json({ message: 'Insufficient shares' });
    }

    const user = await User.findById(req.user._id);
    const proceeds = shares * price;
    let order;

    if (orderType === 'market') {
      // Add proceeds to balance
      user.balance += proceeds;
      await user.save();

      // Create filled order
      order = await Order.create({
        userId: req.user._id,
        symbol,
        type: 'SELL',
        orderType,
        shares,
        price,
        total: proceeds,
        status: 'FILLED',
      });

      // Update holding
      holding.shares -= shares;
      if (holding.shares === 0) {
        await Portfolio.deleteOne({ _id: holding._id });
      } else {
        await holding.save();
      }
    } else {
      order = await Order.create({
        userId: req.user._id,
        symbol,
        type: 'SELL',
        orderType,
        shares,
        price,
        total: proceeds,
        status: 'PENDING',
      });
    }

    res.status(201).json({
      success: true,
      order: order.toObject(),
      balance: user.balance,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ===== GET /api/orders/history =====
router.get('/history', protect, async (req, res) => {
  try {
    await cancelClosedMarketPendingOrders();
    const status = req.query.status;
    const filter = { userId: req.user._id };
    if (status && ['PENDING', 'FILLED', 'CANCELLED'].includes(status)) {
      filter.status = status;
    }

    const orders = await Order.find(filter).sort({ timestamp: -1 });
    res.json(orders);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ===== PATCH /api/orders/:id/cancel =====
router.patch('/:id/cancel', protect, async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, userId: req.user._id });
    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }
    if (order.status !== 'PENDING') {
      return res.status(400).json({ message: 'Only pending orders can be cancelled' });
    }

    order.status = 'CANCELLED';
    await order.save();
    res.json({ success: true, order: order.toObject() });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.cancelClosedMarketPendingOrders = cancelClosedMarketPendingOrders;

module.exports = router;
