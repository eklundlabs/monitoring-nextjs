type Line = { sku: string; quantity: number; price?: number };

export function totalOf(lines: Line[]): number {
    let total = 0;

    for (const line of lines) {
        total += priceOf(line) * line.quantity;
    }

    return total;
}

function priceOf(line: Line): number {
    if (line.price === undefined) {
        throw new Error(`No price for ${line.sku}`);
    }

    return line.price;
}
