// app/profile/page.tsx
'use client';

import { useState, useEffect } from 'react';
import { getUserOrders, getOrderById, cancelOrder } from '@/lib/order-api';
import { Order, OrderItem } from '@/types/order';
import { useRouter } from 'next/navigation';
import { formatDeliveryDate } from '@/lib/booking-api';
import RateDeliveredItems from '@/components/reviews/RateDeliveredItems';
import { useLanguage } from '@/context/LanguageContext';
import { dateLocale } from '@/lib/i18n/translations';
import OrderAgainButton from '@/components/profile/OrderAgainButton';
import OrderProgress from '@/components/profile/OrderProgress';
import CancelOrderDialog, { type CancelDialogMode } from '@/components/profile/CancelOrderDialog';
import RefundNotice from '@/components/profile/RefundNotice';
import type { TranslationKey } from '@/lib/i18n/translations';

// Helper function to calculate order total
const calculateOrderTotal = (order: Order): number => {
  if (order.finalAmount && order.finalAmount > 0) {
    return order.finalAmount;
  }
  if (order.totalAmount && order.totalAmount > 0) {
    return order.totalAmount;
  }
  if (order.products && order.products.length > 0) {
    return order.products.reduce((total, item) => {
      const itemPrice = item.price || 0;
      return total + (itemPrice * item.quantity);
    }, 0);
  }
  return 0;
};

// Helper function to calculate subtotal
const calculateSubtotal = (products: OrderItem[]): number => {
  if (!products || products.length === 0) return 0;
  return products.reduce((total, item) => {
    const itemPrice = item.price || 0;
    return total + (itemPrice * item.quantity);
  }, 0);
};

// Helper function to get product display name without variant
const getProductDisplayName = (item: OrderItem): string => {
  if (item.name) {
    return item.name;
  }
  const productName = typeof item.product === 'string' ? 'Product' : (item.product?.name || 'Product');
  return productName;
};

// Helper to get item total
const getItemTotal = (item: OrderItem): number => {
  const price = item.price || 0;
  return price * item.quantity;
};

// ✅ Format amount with Indian commas: 5600 → 5,600.00
const formatAmount = (amount: number): string => {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
};

// ✅ Format weight (e.g. 250g, 1kg) — returns null if no weight
const formatWeight = (item: OrderItem): string | null => {
  if (!item.weight || item.weight <= 0) return null;
  const unit = item.weightUnit === 'gram' ? 'g' : item.weightUnit === 'kg' ? 'kg' : (item.weightUnit || 'g');
  return `${item.weight}${unit}`;
};

export default function UserProfile() {
  const { t, lang } = useLanguage();
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [cancelledOrders, setCancelledOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  // null = closed, 'confirm' = Are you sure?, 'blocked' = can't cancel any more
  const [cancelMode, setCancelMode] = useState<CancelDialogMode | null>(null);
  const [cancelError, setCancelError] = useState('');
  const [showCancelledOrdersModal, setShowCancelledOrdersModal] = useState(false);
  const [cancellationReason, setCancellationReason] = useState('');
  const [showPDFModal, setShowPDFModal] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string>('');
  const [pdfLoading, setPdfLoading] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const fetchOrders = async () => {
      try {
        setLoading(true);
        setError(null);

        console.log('🔄 Fetching user orders...');
        // ✅ CORRECT: No token argument - function gets it internally
        const userOrders = await getUserOrders();

        console.log('📦 Orders fetched:', userOrders);

        setOrders(userOrders);

        // Separate active and cancelled orders
        const nonCancelledOrders = userOrders.filter(order => order.orderStatus !== 'cancelled');
        const cancelledOrdersList = userOrders.filter(order => order.orderStatus === 'cancelled');

        setActiveOrders(nonCancelledOrders);
        setCancelledOrders(cancelledOrdersList);

      } catch (err: unknown) {
        console.error('Error fetching orders:', err);
        setError(err instanceof Error ? err.message : 'Failed to load orders.');
      } finally {
        setLoading(false);
      }
    };

    fetchOrders();
  }, []);

  const fetchOrderDetails = async (orderId: string) => {
    try {
      // ✅ CORRECT: Only one argument - orderId (token from localStorage)
      const order = await getOrderById(orderId);
      setSelectedOrder(order);

    } catch (err: unknown) {
      console.error('Error fetching order details:', err);
      setError(`Failed to load order details: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  };

  // Replace one order everywhere it is shown (e.g. after reading its latest status)
  const patchOrder = (updated: Order) => {
    const merge = (list: Order[]) => list.map(o => (o._id === updated._id ? { ...o, ...updated } : o));
    setOrders(merge);
    setActiveOrders(merge);
  };

  const handleCancelOrder = async (order: Order) => {
    setCancelError('');
    setCancellationReason('');
    setCancellingOrderId(order._id);
    // The shop may have started packing since this page was opened: check the latest status first
    let latest = order;
    try {
      const fresh = await getOrderById(order._id);
      if (fresh) {
        latest = { ...order, ...fresh };
        patchOrder(latest);
      }
    } catch {
      // offline or server busy: fall back to what is on screen (the server checks again anyway)
    } finally {
      setCancellingOrderId(null);
    }
    setSelectedOrder(latest);
    setCancelMode(isCancellableNow(latest) ? 'confirm' : 'blocked');
  };

  const closeCancelDialog = () => {
    setCancelMode(null);
    setSelectedOrder(null);
    setCancellationReason('');
    setCancelError('');
  };

  const confirmCancelOrder = async () => {
    if (!selectedOrder) return;

    try {
      setCancellingOrderId(selectedOrder._id);
      // ✅ CORRECT: Two arguments (orderId, cancellationReason) - no token
      await cancelOrder(selectedOrder._id, cancellationReason);

      // Update the orders state
      const updatedOrders = orders.map(order =>
        order._id === selectedOrder._id
          ? { ...order, orderStatus: 'cancelled' as const }
          : order
      );
      setOrders(updatedOrders);

      // Move from active to cancelled
      setActiveOrders(prevOrders =>
        prevOrders.filter(order => order._id !== selectedOrder._id)
      );

      setCancelledOrders(prevOrders => [
        { ...selectedOrder, orderStatus: 'cancelled' },
        ...prevOrders
      ]);

      closeCancelDialog();
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'NOT_CANCELLABLE') {
        try {
          const fresh = await getOrderById(selectedOrder._id);
          if (fresh) {
            const latest = { ...selectedOrder, ...fresh };
            patchOrder(latest);
            setSelectedOrder(latest);
          }
        } catch {}
        setCancelMode('blocked');
      } else {
        setCancelError(t('cancel.failed'));
      }
      console.error('Error cancelling order:', err);
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handleViewPDF = async (orderId: string) => {
    try {
      setPdfLoading(true);
      const token = localStorage.getItem('otp_auth_token');
      if (!token) {
        setError('Please log in to view receipt');
        setPdfLoading(false);
        return;
      }

      // Use env as is (http://localhost:5000) and add /api in the path
      const apiUrl = process.env.NEXT_PUBLIC_API_URL;
      const pdfEndpoint = `${apiUrl}/api/orders/${orderId}/receipt/pdf`;

      const response = await fetch(pdfEndpoint, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        throw new Error('Failed to fetch PDF');
      }

      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);

      setPdfUrl(blobUrl);
      setShowPDFModal(true);

    } catch (err: unknown) {
      console.error('Error opening PDF:', err);
      setError('Failed to load PDF. Please try again.');
    } finally {
      setPdfLoading(false);
    }
  };

  const closePDFModal = () => {
    if (pdfUrl) {
      URL.revokeObjectURL(pdfUrl);
    }
    setShowPDFModal(false);
    setPdfUrl('');
  };

  const deliveryStatusOf = (order: Order) => (order as { deliveryStatus?: string }).deliveryStatus || '';

  // Customers can cancel until packing starts (admin sets "processing") and before pickup
  const isCancellableNow = (order: Order): boolean =>
    ['pending', 'confirmed'].includes(order.orderStatus) &&
    !['picked_up', 'delivered'].includes(deliveryStatusOf(order));

  // The button stays visible while the order is on its way, so customers learn why they can't cancel
  const canCancelOrder = (order: Order): boolean =>
    ['pending', 'confirmed', 'processing', 'shipped'].includes(order.orderStatus) &&
    deliveryStatusOf(order) !== 'delivered';

  const getStatusBadge = (status: string, type: 'order' | 'payment', paymentMethod?: string) => {
    const statusColors = {
      order: {
        pending: 'bg-yellow-100 text-yellow-800 border border-yellow-200',
        confirmed: 'bg-blue-100 text-blue-800 border border-blue-200',
        processing: 'bg-purple-100 text-purple-800 border border-purple-200',
        shipped: 'bg-purple-100 text-purple-800 border border-purple-200',
        delivered: 'bg-green-100 text-green-800 border border-green-200',
        cancelled: 'bg-red-100 text-red-800 border border-red-200'
      },
      payment: {
        pending: 'bg-yellow-100 text-yellow-800 border border-yellow-200',
        completed: 'bg-green-100 text-green-800 border border-green-200',
        failed: 'bg-red-100 text-red-800 border border-red-200'
      }
    };

    const typeColors = type === 'order' ? statusColors.order : statusColors.payment;
    const colorClass = typeColors[status as keyof typeof typeColors] || 'bg-gray-100 text-gray-800 border border-gray-200';

    return (
      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${colorClass}`}>
        {statusLabel(status, type, paymentMethod)}
      </span>
    );
  };

  // Plain words for customers ("Pending" alone was unclear: order or payment?)
  const statusLabel = (status: string, type: 'order' | 'payment', paymentMethod?: string) => {
    const key = type === 'payment' && status === 'pending' && paymentMethod === 'cod'
      ? 'status.payment.cod'
      : `status.${type}.${status}`;
    const text = t(key as TranslationKey);
    return text === key ? status.charAt(0).toUpperCase() + status.slice(1) : text;
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FCFD] py-12">
        <div className="container mx-auto px-4">
          <div className="flex justify-center items-center py-12">
            <div className="text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#008FB8] mx-auto"></div>
              <p className="mt-4 text-[#315A6E]">{t('profile.loading')}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#F8FCFD] py-12">
        <div className="container mx-auto px-4">
          <div className="bg-white rounded-lg shadow-md p-8 text-center border border-[#B8DCE7]">
            <div className="text-red-600 mb-4 font-medium">{error}</div>
            <button
              onClick={() => window.location.reload()}
              className="bg-[#064B6A] text-white px-6 py-3 rounded-lg hover:bg-[#008FB8] transition-all duration-200 font-medium cursor-pointer"
            >
              Try Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FCFD] py-12">
      <div className="container mx-auto px-4">
        {/* Header Section */}
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-[#063B5C]">{t('profile.title')}</h1>
          <p className="text-[#315A6E] mt-1">{t('profile.subtitle')}</p>
        </div>

        {activeOrders.length === 0 && cancelledOrders.length === 0 ? (
          <div className="bg-white rounded-lg shadow-md p-8 text-center border border-[#B8DCE7]">
            <div className="max-w-md mx-auto">
              <div className="w-20 h-20 bg-[#EAF8FC] rounded-full flex items-center justify-center mx-auto mb-6">
                <svg className="w-10 h-10 text-[#315A6E]/50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                </svg>
              </div>
              <h3 className="text-2xl font-bold text-[#063B5C] mb-2">{t('profile.noOrders')}</h3>
              <p className="text-[#315A6E] mb-6">{t('profile.noOrdersText')}</p>
              <button
                onClick={() => router.push('/products')}
                className="bg-[#064B6A] text-white px-6 py-3 rounded-lg hover:bg-[#008FB8] transition-all duration-200 font-medium cursor-pointer"
              >
                {t('profile.startShopping')}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
            {/* Sidebar - Profile Summary */}
            <div className="lg:col-span-1 space-y-6">
              <div className="sticky top-6 space-y-6">
                {/* Profile Summary Card */}
                <div className="bg-white rounded-lg shadow-md p-6 border border-[#B8DCE7]">
                  <h3 className="text-lg font-semibold text-[#063B5C] mb-4">{t('profile.summary')}</h3>
                  <div className="space-y-3">
                    <div className="flex justify-between items-center">
                      <span className="text-[#315A6E]">{t('profile.orders')}</span>
                      <span className="font-semibold text-[#063B5C]">{activeOrders.length}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-[#315A6E]">{t('profile.cancelled')}</span>
                      <span className="font-semibold text-[#063B5C]">{cancelledOrders.length}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-[#315A6E]">{t('profile.totalOrders')}</span>
                      <span className="font-semibold text-[#063B5C]">{orders.length}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-[#315A6E]">{t('profile.totalSpent')}</span>
                      <span className="font-semibold text-[#063B5C]">
                        ₹{formatAmount(orders.reduce((total, order) => total + calculateOrderTotal(order), 0))}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Quick Actions */}
                <div className="bg-white rounded-lg shadow-md p-6 border border-[#B8DCE7]">
                  <h3 className="text-lg font-semibold text-[#063B5C] mb-4">{t('profile.quickActions')}</h3>
                  <div className="space-y-3">
                    {cancelledOrders.length > 0 && (
                      <button
                        onClick={() => setShowCancelledOrdersModal(true)}
                        className="w-full px-4 py-3 bg-[#F8FCFD] text-[#315A6E] rounded-lg hover:bg-[#EAF8FC] font-medium transition-colors text-left flex items-center gap-3 border border-[#B8DCE7] cursor-pointer"
                      >
                        <svg className="w-5 h-5 text-[#315A6E]/60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                        View Cancelled Orders ({cancelledOrders.length})
                      </button>
                    )}
                    <button
                      onClick={() => router.push('/products')}
                      className="w-full px-4 py-3 bg-[#F8FCFD] text-[#315A6E] rounded-lg hover:bg-[#EAF8FC] font-medium transition-colors text-left flex items-center gap-3 border border-[#B8DCE7] cursor-pointer"
                    >
                      <svg className="w-5 h-5 text-[#315A6E]/60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                      {t('common.continueShopping')}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Main Content - Orders */}
            <div className="lg:col-span-3 space-y-6">
              <RateDeliveredItems />
              <div className="bg-white rounded-lg shadow-md border border-[#B8DCE7] overflow-hidden">
                <div className="px-6 py-4 border-b border-[#B8DCE7] bg-[#F8FCFD]">
                  <div className="flex justify-between items-center">
                    <div>
                      <h2 className="text-xl font-semibold text-[#063B5C]">{t('profile.orders')}</h2>
                      <p className="text-[#315A6E] mt-1 text-sm">
                        {activeOrders.length === 1 ? t('profile.ordersCountOne') : t('profile.ordersCount', { n: activeOrders.length })}
                      </p>
                    </div>
                    {cancelledOrders.length > 0 && (
                      <button
                        onClick={() => setShowCancelledOrdersModal(true)}
                        className="text-[#008FB8] hover:text-[#064B6A] font-medium text-sm flex items-center gap-2 cursor-pointer"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                        View Cancelled ({cancelledOrders.length})
                      </button>
                    )}
                  </div>
                </div>

                {activeOrders.length === 0 ? (
                  <div className="p-8 text-center">
                    <div className="w-16 h-16 bg-[#EAF8FC] rounded-full flex items-center justify-center mx-auto mb-4">
                      <svg className="w-8 h-8 text-[#315A6E]/50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </div>
                    <h3 className="text-lg font-semibold text-[#063B5C] mb-2">No active orders</h3>
                    <p className="text-[#315A6E] mb-4">All your current orders are completed or cancelled</p>
                    <button
                      onClick={() => router.push('/products')}
                      className="bg-[#064B6A] text-white px-6 py-2 rounded-lg hover:bg-[#008FB8] transition-all duration-200 font-medium cursor-pointer"
                    >
                      {t('profile.startShopping')}
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-[#B8DCE7]">
                    {activeOrders.map((order) => {
                      const orderTotal = calculateOrderTotal(order);
                      const subtotal = calculateSubtotal(order.products || []);

                      return (
                        <div
                          key={order._id}
                          className="p-6 hover:bg-[#F8FCFD] transition-all duration-200 group"
                        >
                          <div className="flex flex-col lg:flex-row lg:justify-between lg:items-start gap-4">
                            <div className="flex-1">
                              <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-3">
                                <h3 className="text-lg font-semibold text-[#063B5C]">
                                  Order #{order.orderId || order._id?.slice(-8)}
                                </h3>
                                <div className="flex flex-wrap gap-2">
                                  {getStatusBadge(order.orderStatus, 'order')}
                                  {getStatusBadge(order.paymentStatus, 'payment', order.paymentMethod)}
                                </div>
                              </div>
                              <RefundNotice order={order} />

                              <p className="text-[#315A6E] mb-3 text-sm">
                                {t('profile.placedOn', { date: formatDate(order.createdAt) })}
                                {order.deliveryDate && (
                                  <span className="ml-2 font-semibold text-[#008FB8]">
                                    · {t('profile.delivery', { date: formatDeliveryDate(order.deliveryDate, undefined, dateLocale(lang)) })}
                                    {order.deliverySlot?.label ? `, ${order.deliverySlot.label}` : ''}
                                  </span>
                                )}
                              </p>

                              <OrderProgress orderStatus={order.orderStatus} deliveryStatus={(order as { deliveryStatus?: string }).deliveryStatus} />

                              <div className="flex flex-wrap items-center gap-3 text-sm">
                                <span className="text-[#315A6E]">{(order.products?.length || 0) === 1 ? t('cartBar.itemsOne') : t('cartBar.items', { n: order.products?.length || 0 })}</span>
                                <span className="text-[#315A6E]/50">•</span>
                                <span className="font-semibold text-[#063B5C]">
                                  ₹{formatAmount(orderTotal)}
                                </span>
                                {orderTotal > 0 && subtotal > orderTotal && (
                                  <>
                                    <span className="text-[#315A6E]/50">•</span>
                                    <span className="text-[#315A6E]/60 line-through text-xs">
                                      ₹{formatAmount(subtotal)}
                                    </span>
                                  </>
                                )}
                                <span className="text-[#315A6E]/50">•</span>
                                <span className="text-[#315A6E]">{order.paymentMethod === 'cod' ? t('profile.payCod') : t('profile.payOnline')}</span>
                              </div>

                              {/* Order Items Preview */}
                              <div className="mt-4 flex flex-wrap gap-3">
                                {order.products?.slice(0, 3).map((item, index) => {
                                  const itemTotal = getItemTotal(item);
                                  const weight = formatWeight(item);

                                  return (
                                    <div key={index} className="flex items-center gap-2 bg-[#F8FCFD] rounded-lg px-3 py-2 border border-[#B8DCE7]">
                                      <span className="text-sm text-[#315A6E]">
                                        {getProductDisplayName(item)}
                                        {weight && <span className="text-[#315A6E]/70"> ({weight})</span>}
                                      </span>
                                      {/* ✅ Quantity shown */}
                                      <span className="text-xs text-[#315A6E]/70 bg-white px-1 rounded border border-[#B8DCE7]">
                                        Quantity: {item.quantity}
                                      </span>
                                      <span className="text-xs font-semibold text-[#063B5C]">
                                        ₹{formatAmount(itemTotal)}
                                      </span>
                                    </div>
                                  );
                                })}
                                {order.products && order.products.length > 3 && (
                                  <div className="flex items-center gap-2 bg-[#F8FCFD] rounded-lg px-3 py-2 border border-[#B8DCE7]">
                                    <span className="text-sm text-[#315A6E]">
                                      +{order.products.length - 3} more
                                    </span>
                                  </div>
                                )}
                                {(order.addons || []).map((addon, index) => (
                                  <div key={`addon-${index}`} className="flex items-center justify-between gap-2 bg-amber-50 rounded-lg px-3 py-2 border border-amber-200">
                                    <span className="text-sm text-[#063B5C]">🍳 {addon.name} × {addon.quantity}</span>
                                    <span className="text-xs font-semibold text-[#063B5C]">₹{formatAmount(addon.price * addon.quantity)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>

                            {/* Action Buttons */}
                            <div className="flex flex-col gap-2 lg:items-end">
                              {canCancelOrder(order) && (
                                <button
                                  onClick={() => handleCancelOrder(order)}
                                  disabled={cancellingOrderId === order._id}
                                  className="border border-red-600 text-red-600 px-4 py-2 rounded-lg hover:bg-red-600 hover:text-white transition-colors font-medium text-sm flex items-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  {cancellingOrderId === order._id ? (
                                    <>
                                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-red-600"></div>
                                      Cancelling...
                                    </>
                                  ) : (
                                    <>
                                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                      </svg>
                                      {t('profile.cancelOrder')}
                                    </>
                                  )}
                                </button>
                              )}

                              {order.orderStatus !== 'cancelled' && (
                                <OrderAgainButton items={order.products} />
                              )}

                              <button
                                onClick={() => handleViewPDF(order._id)}
                                disabled={pdfLoading}
                                className="border border-[#008FB8] text-[#008FB8] px-4 py-2 rounded-lg hover:bg-[#008FB8] hover:text-white transition-colors font-medium text-sm flex items-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                              >
                                {pdfLoading ? (
                                  <>
                                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-[#008FB8]"></div>
                                    Loading...
                                  </>
                                ) : (
                                  <>
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
                                    </svg>
                                    {t('profile.viewInvoice')}
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Cancel Order Confirmation Modal */}
        {cancelMode && selectedOrder && (
          <CancelOrderDialog
            mode={cancelMode}
            orderNumber={selectedOrder.orderId || selectedOrder._id?.slice(-8)}
            items={(selectedOrder.products || []).map(item => `${getProductDisplayName(item)} × ${item.quantity}`)}
            total={formatAmount(calculateOrderTotal(selectedOrder))}
            paidOnline={selectedOrder.paymentMethod !== 'cod' && selectedOrder.paymentStatus === 'completed'}
            onTheWay={selectedOrder.orderStatus === 'shipped' || ['picked_up', 'delivered'].includes(deliveryStatusOf(selectedOrder))}
            reason={cancellationReason}
            busy={cancellingOrderId !== null}
            error={cancelError}
            onReasonChange={setCancellationReason}
            onConfirm={confirmCancelOrder}
            onClose={closeCancelDialog}
          />
        )}

        {/* PDF Modal */}
        {showPDFModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col border border-[#B8DCE7]">
              <div className="px-6 py-4 border-b border-[#B8DCE7] bg-[#F8FCFD] flex justify-between items-center flex-shrink-0">
                <h3 className="text-xl font-semibold text-[#063B5C]">Order Receipt</h3>
                <div className="flex items-center gap-3">
                  <a
                    href={pdfUrl}
                    download={`receipt-${selectedOrder?.orderId || selectedOrder?._id?.slice(-8)}.pdf`}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#064B6A] text-white rounded-lg hover:bg-[#008FB8] transition-colors font-medium text-sm cursor-pointer"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    Download
                  </a>
                  <button
                    onClick={closePDFModal}
                    className="text-[#315A6E]/60 hover:text-[#063B5C] transition-colors p-2 hover:bg-white rounded-lg cursor-pointer"
                  >
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-hidden min-h-[500px]">
                {pdfLoading ? (
                  <div className="flex items-center justify-center h-full">
                    <div className="text-center">
                      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#008FB8] mx-auto"></div>
                      <p className="mt-4 text-[#315A6E]">Loading PDF...</p>
                    </div>
                  </div>
                ) : pdfUrl ? (
                  <iframe
                    src={pdfUrl}
                    className="w-full h-full min-h-[500px]"
                    title="Order Receipt"
                  />
                ) : (
                  <div className="flex items-center justify-center h-full">
                    <div className="text-center">
                      <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                        <svg className="w-8 h-8 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      </div>
                      <h3 className="text-lg font-semibold text-[#063B5C] mb-2">Failed to load PDF</h3>
                      <p className="text-[#315A6E]">The receipt could not be loaded. Please try again.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Cancelled Orders Modal */}
        {showCancelledOrdersModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-lg shadow-xl max-w-4xl w-full max-h-[90vh] overflow-hidden border border-[#B8DCE7]">
              <div className="px-6 py-4 border-b border-[#B8DCE7] bg-[#F8FCFD] flex justify-between items-center flex-shrink-0">
                <h3 className="text-xl font-semibold text-[#063B5C]">
                  Cancelled Orders ({cancelledOrders.length})
                </h3>
                <button
                  onClick={() => setShowCancelledOrdersModal(false)}
                  className="text-[#315A6E]/60 hover:text-[#063B5C] transition-colors p-2 hover:bg-white rounded-lg cursor-pointer"
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <div className="overflow-y-auto max-h-[calc(90vh-80px)]">
                {cancelledOrders.length === 0 ? (
                  <div className="p-8 text-center">
                    <div className="w-16 h-16 bg-[#EAF8FC] rounded-full flex items-center justify-center mx-auto mb-4">
                      <svg className="w-8 h-8 text-[#315A6E]/50" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </div>
                    <h3 className="text-lg font-semibold text-[#063B5C] mb-2">No cancelled orders</h3>
                    <p className="text-[#315A6E]">You haven&apos;t cancelled any orders yet</p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#B8DCE7]">
                    {cancelledOrders.map((order) => {
                      const orderTotal = calculateOrderTotal(order);

                      return (
                        <div
                          key={order._id}
                          className="p-6 hover:bg-[#F8FCFD] cursor-pointer transition-all duration-200"
                          onClick={() => {
                            setSelectedOrder(order);
                            setShowCancelledOrdersModal(false);
                          }}
                        >
                          <div className="flex flex-col lg:flex-row lg:justify-between lg:items-start gap-4">
                            <div className="flex-1">
                              <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-3">
                                <h3 className="text-lg font-semibold text-[#063B5C]">
                                  Order #{order.orderId || order._id?.slice(-8)}
                                </h3>
                                <div className="flex flex-wrap gap-2">
                                  {getStatusBadge(order.orderStatus, 'order')}
                                  {getStatusBadge(order.paymentStatus, 'payment', order.paymentMethod)}
                                </div>
                              </div>
                              <RefundNotice order={order} />

                              <p className="text-[#315A6E] mb-3 text-sm">
                                Cancelled on {formatDate(order.updatedAt || order.createdAt)}
                              </p>

                              <div className="flex flex-wrap items-center gap-3 text-sm">
                                <span className="text-[#315A6E]">{(order.products?.length || 0) === 1 ? t('cartBar.itemsOne') : t('cartBar.items', { n: order.products?.length || 0 })}</span>
                                <span className="text-[#315A6E]/50">•</span>
                                <span className="font-semibold text-[#063B5C]">
                                  ₹{formatAmount(orderTotal)}
                                </span>
                                <span className="text-[#315A6E]/50">•</span>
                                <span className="text-[#315A6E]">{order.paymentMethod === 'cod' ? t('profile.payCod') : t('profile.payOnline')}</span>
                              </div>

                              {/* Order Items Preview */}
                              <div className="mt-4 flex flex-wrap gap-3">
                                {order.products?.slice(0, 3).map((item, index) => {
                                  const itemTotal = getItemTotal(item);
                                  const weight = formatWeight(item);

                                  return (
                                    <div key={index} className="flex items-center gap-2 bg-[#F8FCFD] rounded-lg px-3 py-2 border border-[#B8DCE7]">
                                      <span className="text-sm text-[#315A6E]">
                                        {getProductDisplayName(item)}
                                        {weight && <span className="text-[#315A6E]/70"> ({weight})</span>}
                                      </span>
                                      {/* ✅ Quantity shown */}
                                      <span className="text-xs text-[#315A6E]/70 bg-white px-1 rounded border border-[#B8DCE7]">
                                        Quantity: {item.quantity}
                                      </span>
                                      <span className="text-xs font-semibold text-[#063B5C]">
                                        ₹{formatAmount(itemTotal)}
                                      </span>
                                    </div>
                                  );
                                })}
                                {order.products && order.products.length > 3 && (
                                  <div className="flex items-center gap-2 bg-[#F8FCFD] rounded-lg px-3 py-2 border border-[#B8DCE7]">
                                    <span className="text-sm text-[#315A6E]">
                                      +{order.products.length - 3} more
                                    </span>
                                  </div>
                                )}
                                {(order.addons || []).map((addon, index) => (
                                  <div key={`addon-${index}`} className="flex items-center justify-between gap-2 bg-amber-50 rounded-lg px-3 py-2 border border-amber-200">
                                    <span className="text-sm text-[#063B5C]">🍳 {addon.name} × {addon.quantity}</span>
                                    <span className="text-xs font-semibold text-[#063B5C]">₹{formatAmount(addon.price * addon.quantity)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-col gap-2 lg:items-end">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleViewPDF(order._id);
                                }}
                                className="border border-[#008FB8] text-[#008FB8] px-4 py-2 rounded-lg hover:bg-[#008FB8] hover:text-white transition-colors font-medium text-sm flex items-center gap-2 whitespace-nowrap cursor-pointer"
                              >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
                                </svg>
                                {t('profile.viewInvoice')}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}