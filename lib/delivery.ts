// lib/delivery.ts — the delivery charge the shop set in Admin → Settings.
// The server adds the same charge when the order is placed; this only shows it on the bill.
'use client';

import { useEffect, useState } from 'react';
import { settingsAPI } from '@/lib/settings-api';

export type DeliverySettings = { deliveryCharge: number; freeDeliveryAbove: number };

/** Same rule as the server (sea-backend/services/deliveryCharge.js). */
export const deliveryFeeFor = (subtotal: number, s: DeliverySettings) => {
  const charge = Math.max(0, Number(s.deliveryCharge) || 0);
  const freeAbove = Math.max(0, Number(s.freeDeliveryAbove) || 0);
  if (charge === 0) return 0;
  if (freeAbove > 0 && subtotal >= freeAbove) return 0;
  return charge;
};

let cached: Promise<DeliverySettings> | null = null;
const load = () => {
  if (!cached) {
    cached = settingsAPI
      .getPublicSettings()
      .then(res => ({
        deliveryCharge: Number(res.data?.deliveryCharge) || 0,
        freeDeliveryAbove: Number(res.data?.freeDeliveryAbove) || 0,
      }))
      .catch(() => {
        cached = null;
        return { deliveryCharge: 0, freeDeliveryAbove: 0 };
      });
  }
  return cached;
};

/** Delivery charge for a subtotal, plus how much more is needed for free delivery. */
export function useDeliveryCharge(subtotal: number) {
  const [settings, setSettings] = useState<DeliverySettings>({ deliveryCharge: 0, freeDeliveryAbove: 0 });
  useEffect(() => {
    let alive = true;
    load().then(s => { if (alive) setSettings(s); });
    return () => { alive = false; };
  }, []);
  const fee = deliveryFeeFor(subtotal, settings);
  const moreForFree = fee > 0 && settings.freeDeliveryAbove > 0 ? Math.max(0, settings.freeDeliveryAbove - subtotal) : 0;
  return { fee, moreForFree, settings };
}
