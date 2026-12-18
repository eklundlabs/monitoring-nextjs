class PaymentFailed extends Error {
    name = 'PaymentFailed';
}

export async function GET() {
    throw new PaymentFailed('Card declined for order 4821');
}
