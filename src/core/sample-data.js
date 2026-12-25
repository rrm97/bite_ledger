import { toLocalMonthKey } from './models.js';

/**
 * Realistic sample Swiggy & Zomato orders across 6 months for instant dashboard preview.
 * Includes intentional naming variations (e.g. Chicken Dum Biryani / Hyderabadi Chicken Biriyani / Chicken Biryani [Boneless])
 * so users can immediately test fuzzy food item grouping & search.
 */
export function generateSampleOrders(nowMs = Date.now()) {
  const day = 86400000;
  const templates = [
    {
      platform: 'swiggy',
      restaurantName: 'Meghana Foods',
      restaurantArea: 'Koramangala',
      daysAgo: 2,
      totalAmount: 545,
      status: 'delivered',
      items: [
        { name: 'Meghana Special Boneless Chicken Biryani', quantity: 1, totalPrice: 380, isVeg: false },
        { name: 'Guntur Chicken (Half)', quantity: 1, totalPrice: 165, isVeg: false }
      ]
    },
    {
      platform: 'zomato',
      restaurantName: 'Leon\'s Burgers & Wings',
      restaurantArea: 'Indiranagar',
      daysAgo: 5,
      totalAmount: 428,
      status: 'delivered',
      items: [
        { name: 'Double Chicken Fillet Burger [Regular]', quantity: 1, totalPrice: 285, isPriceEstimated: true, isVeg: false },
        { name: 'Peri Peri French Fries (Medium)', quantity: 1, totalPrice: 143, isPriceEstimated: true, isVeg: true }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'Third Wave Coffee',
      restaurantArea: 'HSR Layout',
      daysAgo: 8,
      totalAmount: 365,
      status: 'delivered',
      items: [
        { name: 'Classic Cold Coffee (350ml)', quantity: 1, totalPrice: 235, isVeg: true },
        { name: 'Butter Croissant', quantity: 1, totalPrice: 130, isVeg: true }
      ]
    },
    {
      platform: 'zomato',
      restaurantName: 'Meghana Foods',
      restaurantArea: 'Koramangala',
      daysAgo: 14,
      totalAmount: 410,
      status: 'delivered',
      items: [
        { name: 'Chicken Dum Biryani [Boneless]', quantity: 1, totalPrice: 410, isPriceEstimated: true, isVeg: false }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'Pizza Bakery',
      restaurantArea: 'Indiranagar',
      daysAgo: 21,
      totalAmount: 790,
      status: 'delivered',
      items: [
        { name: 'Classic Margherita Pizza [10 Inches]', quantity: 1, totalPrice: 495, isVeg: true },
        { name: 'Stuffed Garlic Bread', quantity: 1, totalPrice: 295, isVeg: true }
      ]
    },
    {
      platform: 'zomato',
      restaurantName: 'Truffles',
      restaurantArea: 'St. Marks Road',
      daysAgo: 29,
      totalAmount: 495,
      status: 'delivered',
      items: [
        { name: 'All American Chicken Burger', quantity: 1, totalPrice: 310, isPriceEstimated: true, isVeg: false },
        { name: 'Classic Cold Coffee', quantity: 1, totalPrice: 185, isPriceEstimated: true, isVeg: true }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'Nandhana Palace',
      restaurantArea: 'BTM Layout',
      daysAgo: 37,
      totalAmount: 460,
      status: 'delivered',
      items: [
        { name: 'Hyderabadi Chicken Biriyani', quantity: 1, totalPrice: 360, isVeg: false },
        { name: 'Coke (250ml)', quantity: 2, totalPrice: 100, isVeg: true }
      ]
    },
    {
      platform: 'zomato',
      restaurantName: 'Brik Oven',
      restaurantArea: 'Church Street',
      daysAgo: 45,
      totalAmount: 840,
      status: 'delivered',
      items: [
        { name: 'Margherita Pizza (Medium)', quantity: 1, totalPrice: 540, isPriceEstimated: true, isVeg: true },
        { name: 'Peri Peri Fries', quantity: 1, totalPrice: 180, isPriceEstimated: true, isVeg: true },
        { name: 'Coca Cola (300ml)', quantity: 1, totalPrice: 120, isPriceEstimated: true, isVeg: true }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'Rameshwaram Cafe',
      restaurantArea: 'JP Nagar',
      daysAgo: 54,
      totalAmount: 295,
      status: 'delivered',
      items: [
        { name: 'Ghee Pudi Masala Dosa', quantity: 2, totalPrice: 220, isVeg: true },
        { name: 'Filter Coffee', quantity: 1, totalPrice: 75, isVeg: true }
      ]
    },
    {
      platform: 'zomato',
      restaurantName: 'Empire Restaurant',
      restaurantArea: 'Koramangala',
      daysAgo: 68,
      totalAmount: 520,
      status: 'delivered',
      items: [
        { name: 'Chicken Biryani (Full)', quantity: 1, totalPrice: 320, isPriceEstimated: true, isVeg: false },
        { name: 'Butter Naan', quantity: 2, totalPrice: 110, isPriceEstimated: true, isVeg: true },
        { name: 'Paneer Butter Masala', quantity: 1, totalPrice: 290, isPriceEstimated: true, isVeg: true }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'Third Wave Coffee',
      restaurantArea: 'HSR Layout',
      daysAgo: 76,
      totalAmount: 275,
      status: 'delivered',
      items: [
        { name: 'Iced Cold Coffee', quantity: 1, totalPrice: 275, isVeg: true }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'California Burrito',
      restaurantArea: 'Bellandur',
      daysAgo: 93,
      totalAmount: 389,
      status: 'delivered',
      items: [
        { name: 'Crispy Chicken Burrito Bowl', quantity: 1, totalPrice: 389, isVeg: false }
      ]
    },
    {
      platform: 'zomato',
      restaurantName: 'Rameshwaram Cafe',
      restaurantArea: 'Indiranagar',
      daysAgo: 108,
      totalAmount: 260,
      status: 'delivered',
      items: [
        { name: 'Masala Dosa', quantity: 2, totalPrice: 200, isPriceEstimated: true, isVeg: true },
        { name: 'Filter Coffee', quantity: 1, totalPrice: 60, isPriceEstimated: true, isVeg: true }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'Meghana Foods',
      restaurantArea: 'Koramangala',
      daysAgo: 122,
      totalAmount: 620,
      status: 'delivered',
      items: [
        { name: 'Chicken Boneless Biryani', quantity: 1, totalPrice: 390, isVeg: false },
        { name: 'Paneer Butter Masala', quantity: 1, totalPrice: 230, isVeg: true }
      ]
    },
    {
      platform: 'zomato',
      restaurantName: 'Leon\'s Burgers & Wings',
      restaurantArea: 'Indiranagar',
      daysAgo: 145,
      totalAmount: 350,
      status: 'cancelled',
      items: [
        { name: 'Crispy Chicken Burger', quantity: 1, totalPrice: 240, isPriceEstimated: true, isVeg: false },
        { name: 'French Fries', quantity: 1, totalPrice: 110, isPriceEstimated: true, isVeg: true }
      ]
    },
    {
      platform: 'swiggy',
      restaurantName: 'Truffles',
      restaurantArea: 'Koramangala',
      daysAgo: 158,
      totalAmount: 530,
      status: 'delivered',
      items: [
        { name: 'Crispy Chicken Burger', quantity: 1, totalPrice: 320, isVeg: false },
        { name: 'Ferrero Rocher Thick Shake', quantity: 1, totalPrice: 210, isVeg: true }
      ]
    }
  ];

  return templates.map((t, idx) => {
    const orderTime = nowMs - t.daysAgo * day - (idx % 5) * 3600000;
    const id = String(900000000 + idx * 137);
    const items = t.items.map((it) => ({
      name: it.name,
      quantity: it.quantity,
      totalPrice: it.totalPrice,
      unitPrice: Math.round((it.totalPrice / it.quantity) * 100) / 100,
      isPriceEstimated: Boolean(it.isPriceEstimated),
      isVeg: it.isVeg
    }));
    const itemSubtotal = items.reduce((s, i) => s + i.totalPrice, 0);

    return {
      uid: `${t.platform}:${id}`,
      id,
      platform: t.platform,
      restaurantId: `demo-res-${idx}`,
      restaurantName: t.restaurantName,
      restaurantArea: t.restaurantArea,
      orderTime,
      orderDateISO: new Date(orderTime).toISOString(),
      monthKey: toLocalMonthKey(orderTime),
      totalAmount: t.totalAmount,
      itemSubtotal,
      chargesTotal: Math.round((t.totalAmount - itemSubtotal) * 100) / 100,
      discountAmount: 0,
      status: t.status,
      rawStatus: t.status === 'cancelled' ? 'Cancelled' : 'Delivered',
      items
    };
  });
}
