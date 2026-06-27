import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { stripe } from '@/lib/stripe'

export async function POST(req: Request) {
  try {
    const session = await auth()

    if (!session) {
      return new NextResponse('Unauthorized', { status: 401 })
    }

    const body = await req.json()
    const { items, addressId } = body

    if (!items?.length || !addressId) {
      return new NextResponse('Bad request', { status: 400 })
    }

    // Resolve prices from the catalog — never trust the client-supplied price,
    // otherwise a tampered request could pay an arbitrary amount.
    const productIds: string[] = items.map((i: { id: string }) => i.id)
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, price: true },
    })
    const priceById = new Map(products.map((p) => [p.id, Number(p.price)]))

    let total = 0
    for (const item of items as Array<{ id: string; quantity: number }>) {
      const price = priceById.get(item.id)
      if (price === undefined) {
        return new NextResponse(`Unknown product: ${item.id}`, { status: 400 })
      }
      const qty = Number(item.quantity)
      if (!Number.isInteger(qty) || qty <= 0) {
        return new NextResponse('Invalid quantity', { status: 400 })
      }
      total += price * qty
    }

    // Create payment intent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(total * 100), // Convert to cents
      currency: 'usd',
      metadata: {
        userId: session.user.id,
        addressId,
      },
    })

    return NextResponse.json({ clientSecret: paymentIntent.client_secret })
  } catch (error) {
    console.error('[PAYMENT_INTENT_ERROR]', error)
    return new NextResponse('Internal error', { status: 500 })
  }
} 