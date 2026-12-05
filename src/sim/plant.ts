// PLANTED type blow-up for #534; never commit.
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
type Tree<D extends unknown[]> = D['length'] extends 4 ? string : { readonly [K in Digit as `k${K}`]: Tree<[...D, K]> };
type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
type Paths<T> = T extends object ? { [K in keyof T & string]: K | `${K}.${Paths<T[K]>}` }[keyof T & string] : never;

export type PlantedPaths = Paths<DeepReadonly<Tree<[]>>>;
export const planted: PlantedPaths = 'k1.k2.k3.k4';
