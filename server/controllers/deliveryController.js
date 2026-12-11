const deliveryConfig = require('../config/deliveryConfig');
const { haversineKm, normalizeCoords } = require('../utils/geo');
const { calculateEta } = require('../utils/etaCalculator');
const chowdeck = require('../services/chowdeckClient');

/**
 * Given the customer's coordinates, decides IN_HOUSE vs CHOWDECK_RELAY and
 * returns everything checkout needs to show/charge: fee, ETA, distance.
 * This is intentionally the ONLY place distance is computed — the frontend
 * only ever displays what this returns, it never computes or sends a fee
 * itself, so nobody can tamper with the delivery fee from devtools.
 */
async function resolveDelivery({ customerLat, customerLng, orderSubtotal = 0 }) {
  const distanceKm = haversineKm(
    deliveryConfig.restaurant.latitude,
    deliveryConfig.restaurant.longitude,
    customerLat,
    customerLng
  );

  // --- Scenario A: NEAR -> in-house, free, bypass Chowdeck entirely ---
  if (distanceKm <= deliveryConfig.nearRadiusKm) {
    const eta = calculateEta('IN_HOUSE');
    return {
      mode: 'IN_HOUSE',
      distanceKm: Number(distanceKm.toFixed(2)),
      fee: 0,
      etaMinutes: eta.minutes,
      etaAt: eta.etaAt,
      etaBreakdown: eta.breakdown,
    };
  }

  // --- Scenario B: FAR -> quote Chowdeck Relay, customer pays the exact fare ---
  const quote = await chowdeck.getRelayQuote({
    source: { lat: deliveryConfig.restaurant.latitude, lng: deliveryConfig.restaurant.longitude },
    destination: { lat: customerLat, lng: customerLng },
    estimatedOrderAmount: orderSubtotal,
  });

  const eta = calculateEta('CHOWDECK_RELAY', distanceKm);
  const feeNaira = chowdeck.koboToNaira(quote.totalAmountKobo);

  return {
    mode: 'CHOWDECK_RELAY',
    distanceKm: Number(distanceKm.toFixed(2)),
    fee: feeNaira, // 100% passed through, no markup
    etaMinutes: eta.minutes,
    etaAt: eta.etaAt,
    etaBreakdown: eta.breakdown,
    chowdeck: {
      feeId: quote.feeId,
      deliveryAmountKobo: quote.deliveryAmountKobo,
      safetyFeeKobo: quote.safetyFeeKobo,
    },
  };
}

// POST /api/delivery/quote  { lat, lng, orderSubtotal? }
// Called by the checkout page BEFORE the order is placed, purely to show
// the customer what they'll pay for delivery and how it'll arrive. The
// authoritative recompute (that actually gets stored on the order) happens
// again server-side in orderController.placeOrder — this endpoint never
// itself commits anything.
exports.getQuote = async (req, res, next) => {
  try {
    const { lat, lng } = normalizeCoords(req.body);
    const orderSubtotal = Number(req.body.orderSubtotal) || 0;

    const result = await resolveDelivery({ customerLat: lat, customerLng: lng, orderSubtotal });
    res.json({ delivery: result, nearRadiusKm: deliveryConfig.nearRadiusKm });
  } catch (err) {
    if (err.name === 'ChowdeckError') {
      // The raw Chowdeck error (e.g. "Vendor not found", a missing API key,
      // an unreachable API) is a setup/account problem on our side, not
      // something a customer can act on — showing it to them just looks
      // broken and leaks internals. Log the real reason for whoever's
      // running the restaurant to fix, but keep the customer-facing
      // message generic and reassuring.
      console.error('[Chowdeck delivery quote failed]', err.message, err.data || '');
      return res.status(502).json({
        message: "We couldn't calculate your delivery fee right now.",
      });
    }
    if (err.message?.includes('coordinates')) {
      return res.status(400).json({ message: err.message });
    }
    next(err);
  }
};

// GET /api/delivery/info  (no login)
// Public facts the Offers/About pages and checkout copy need: the kitchen's
// pin and the free-delivery radius. Phone numbers etc. stay in /contact-info.
exports.getDeliveryInfo = (req, res) => {
  res.json({
    restaurant: {
      name: deliveryConfig.restaurant.contactName,
      latitude: deliveryConfig.restaurant.latitude,
      longitude: deliveryConfig.restaurant.longitude,
    },
    nearRadiusKm: deliveryConfig.nearRadiusKm,
  });
};

module.exports.resolveDelivery = resolveDelivery;
