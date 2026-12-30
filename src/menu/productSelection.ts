import {initialSelection} from '../storefront';
import type {Product, Selection} from '../storefront';
import type {DraftLine} from '../cart/cart';

export function selectionForProduct(item: Product, line?: DraftLine): Selection {
  if (!line) return initialSelection(item);
  const selected = new Map(line.modifiers.map(modifier => [modifier.id, modifier.quantity]));
  return Object.fromEntries((item.modifier_groups ?? []).map(group => [
    group.id, Object.fromEntries(group.modifiers.flatMap(modifier => selected.has(modifier.id)
      ? [[modifier.id, selected.get(modifier.id)!]] : [])),
  ]));
}

export function requiresProductSelection(item: Product): boolean {
  return (item.modifier_groups ?? []).some(group => group.min > 0 ||
    (group.max > 0 && group.modifiers.some(modifier => !modifier.stopped && modifier.max_quantity !== 0)));
}

export function editableCartProduct(products: Product[], line: DraftLine): Product | undefined {
  return products.find(item => item.id === line.productId && !item.stopped && item.is_active !== false &&
    ((item.modifier_groups?.length ?? 0) > 0 || line.modifiers.length > 0));
}
