import { describe, it, expect } from 'vitest';
import { scaleLine } from '../public/scale.js';

describe('serves scaler', () => {
  it('scales the amount at the start of a line', () => {
    expect(scaleLine('310 g plain flour', 2)).toBe('620 g plain flour');
    expect(scaleLine('3 tbsp olive oil', 0.5)).toBe('1½ tbsp olive oil');
    expect(scaleLine('1 onion, finely chopped', 2)).toBe('2 onion, finely chopped');
    expect(scaleLine('½ tsp chilli flakes', 3)).toBe('1½ tsp chilli flakes');
    expect(scaleLine('1 3/4 cups milk', 2)).toBe('3½ cups milk');
    expect(scaleLine('2-3 garlic cloves', 2)).toBe('4–6 garlic cloves');
    expect(scaleLine('200ml beef stock', 1.5)).toBe('300ml beef stock');
    expect(scaleLine('4 eggs', 0.75)).toBe('3 eggs');
  });
  it('leaves lines with no amount alone, and rounds sensibly', () => {
    expect(scaleLine('Parmesan, finely grated, to serve', 2)).toBe('Parmesan, finely grated, to serve');
    expect(scaleLine('salt and pepper', 3)).toBe('salt and pepper');
    expect(scaleLine('400 g tagliatelle', 1)).toBe('400 g tagliatelle');
    expect(scaleLine('3 carrots', 1 / 4)).toBe('¾ carrots');
    expect(scaleLine('7 g yeast', 1 / 3)).toBe('2⅓ g yeast');
    expect(scaleLine('1 tsp salt', 1.4)).toBe('1.4 tsp salt');
  });
});
