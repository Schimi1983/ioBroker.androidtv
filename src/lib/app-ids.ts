/** Name and link of an app favorite. */
interface AppFavorite {
    name: string;
    link: string;
}

/**
 * Gives every app favorite an object id of its own.
 *
 * Ids must be unique case-insensitively ("Netflix" and "netflix" would collide). The ids taken from the names are
 * assigned first, in the order of the list; only then the entries without such an id get one. This way a new id never
 * takes the id that another entry already has in an existing installation.
 *
 * @param apps - App favorites with name and link
 * @param toId - Converts a text to an id part, empty if it has no usable characters (e.g. a Cyrillic name)
 * @returns favorites by id, and those for which neither the name nor the link gives an id
 */
export function assignAppIds<T extends AppFavorite>(
    apps: readonly T[],
    toId: (text: string) => string,
): { byId: Map<string, T>; withoutId: T[] } {
    const byId = new Map<string, T>();
    const used = new Set<string>();
    const add = (id: string, app: T): void => {
        used.add(id.toLowerCase());
        byId.set(id, app);
    };
    const remaining: T[] = [];
    for (const app of apps) {
        const id = toId(app.name);
        if (id && !used.has(id.toLowerCase())) {
            add(id, app);
        } else {
            remaining.push(app);
        }
    }
    const withoutId: T[] = [];
    for (const app of remaining) {
        if ([...byId.values()].some(a => a.name.trim() === app.name.trim() && a.link.trim() === app.link.trim())) {
            continue; // the same entry twice needs only one button
        }
        const base = toId(app.name) || toId(app.link);
        if (!base) {
            withoutId.push(app);
            continue;
        }
        let id = base;
        for (let n = 2; used.has(id.toLowerCase()); n++) {
            id = `${base}_${n}`;
        }
        add(id, app);
    }
    return { byId, withoutId };
}
