import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export async function POST() {
  try {
    // Temporary verification for this specific captured payment only.
    const orderNumber = 'MEH-375A557A';
    const tracker = 'track_975481ee-f533-459d-9590-d912ab3597a5';

    const secret = process.env.SAFEPAY_SECRET_KEY;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!secret || !supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'Server configuration incomplete.' },
        { status: 500 },
      );
    }

    // Verify payment directly with Safepay.
    const response = await fetch(
      `https://sandbox.api.getsafepay.com/reporter/api/v1/payments/${tracker}`,
      {
        method: 'GET',
        headers: {
          'X-SFPY-MERCHANT-SECRET': secret,
        },
        cache: 'no-store',
      },
    );

    const result = await response.json();

    if (!response.ok || !result?.ok || !result?.data) {
      console.error('Safepay verification failed:', result);

      return NextResponse.json(
        { error: 'Safepay could not verify this payment.' },
        { status: 502 },
      );
    }

    const payment = result.data;
    console.log(
      'FULL SAFEPAY PAYMENT RESPONSE:',
      JSON.stringify(payment, null, 2),
    );
    const capture = payment.capture;

    // Verify every important payment detail.
    console.log('Safepay verification diagnostic:', {
      token: payment.token,
      tracker: payment.tracker,
      state: payment.state,
      metadataOrderId: payment.metadata?.order_id,
      captureKind: capture?.kind,
      captureTotals: capture?.totals,
    });

    if (
      payment.token !== tracker ||
      payment.state !== 'TRACKER_ENDED' ||
      payment.metadata?.order_id?.value !== orderNumber ||
      capture?.kind !== 'CAPTURE' ||
      capture?.totals?.currency !== 'PKR' ||
      Number(capture?.totals?.amount) !== 1225000
    ) {
      return NextResponse.json(
        { error: 'Payment details did not match the order.' },
        { status: 400 },
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('id, subtotal, advance_amount, payment_status, safepay_tracker')
      .eq('order_number', orderNumber)
      .single();

    if (orderError || !order) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    }

    if (
      order.safepay_tracker !== tracker ||
      Number(order.advance_amount) !== 12250 ||
      Number(order.subtotal) !== 35000
    ) {
      return NextResponse.json(
        { error: 'Database order details did not match.' },
        { status: 400 },
      );
    }

    if (
      order.payment_status === 'partially_paid' ||
      order.payment_status === 'paid'
    ) {
      return NextResponse.json({
        success: true,
        message: 'Payment was already recorded.',
      });
    }

    if (order.payment_status !== 'unpaid') {
      return NextResponse.json(
        { error: 'Unexpected payment status.' },
        { status: 409 },
      );
    }

    const { data: updated, error: updateError } = await supabase
      .from('orders')
      .update({
        payment_status: 'partially_paid',
        paid_amount: 12250,
        remaining_balance: 22750,
      })
      .eq('id', order.id)
      .eq('payment_status', 'unpaid')
      .is('safepay_event_token', null)
      .select('id')
      .maybeSingle();

    if (updateError) {
      console.error('Order reconciliation failed:', updateError);

      return NextResponse.json(
        { error: 'Could not update the order.' },
        { status: 500 },
      );
    }

    if (!updated) {
      return NextResponse.json(
        { error: 'Order was changed concurrently. Check its status.' },
        { status: 409 },
      );
    }

    return NextResponse.json({
      success: true,
      orderNumber,
      paymentStatus: 'partially_paid',
      paidAmount: 12250,
      remainingBalance: 22750,
    });
  } catch (error) {
    console.error('Payment verification error:', error);

    return NextResponse.json(
      { error: 'Payment verification failed.' },
      { status: 500 },
    );
  }
}
