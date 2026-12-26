import { sql, type RawBuilder } from 'kysely';

// SQLite's built-in lower() and LIKE only case-fold ASCII. Fold the common
// Latin accents inside the query so food search keeps its previous behavior
// without moving filtering into the component.
export function foldedFoodText(expression: RawBuilder<string>): RawBuilder<string> {
    let folded = expression;
    const accented = 'áàâäãåāąčćďđéèêëěēęíìîïīłńňóòôöõøōřśššťúùûüůūýÿžźż';
    for (const character of accented) {
        const plain = character.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace('ł', 'l').replace('đ', 'd').replace('ø', 'o');
        folded = sql<string>`replace(replace(${folded}, ${character}, ${plain}), ${character.toUpperCase()}, ${plain})`;
    }
    return sql<string>`lower(${folded})`;
}

/** A search term folded the way the query folds names: lower case, accents and a few letters flattened. */
export function foodSearchTerm(search: string): string {
    return search.trim().toLocaleLowerCase().normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').replace(/[ł]/g, 'l').replace(/[đ]/g, 'd').replace(/[ø]/g, 'o');
}
