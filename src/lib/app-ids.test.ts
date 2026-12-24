import assert from 'node:assert/strict';
import { assignAppIds } from './app-ids';

const toId = (text: string): string => text.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');

function ids(...apps: [name: string, link: string][]): [id: string, link: string][] {
    const { byId } = assignAppIds(
        apps.map(([name, link]) => ({ name, link })),
        toId,
    );
    return [...byId].map(([id, app]) => [id, app.link]);
}

describe('ids of app favorites', () => {
    it('uses the name of the app', () => {
        assert.deepEqual(ids(['Netflix', 'a'], ['Prime Video', 'b']), [
            ['Netflix', 'a'],
            ['Prime_Video', 'b'],
        ]);
    });

    it('adds a number if the id is already used, regardless of upper/lower case', () => {
        assert.deepEqual(ids(['Disney+', 'a'], ['Disney', 'b'], ['disney', 'c']), [
            ['Disney', 'a'],
            ['Disney_2', 'b'],
            ['disney_3', 'c'],
        ]);
    });

    it('never takes the id of another entry that has it by its name', () => {
        assert.deepEqual(ids(['Disney', 'a'], ['Disney+', 'b'], ['Disney 2', 'c']), [
            ['Disney', 'a'],
            ['Disney_2', 'c'],
            ['Disney_3', 'b'],
        ]);
    });

    it('takes the link if the name has no usable characters', () => {
        assert.deepEqual(ids(['ТВ', 'https://tv.example/ru'], ['电视', 'com.example.tv']), [
            ['https_tv_example_ru', 'https://tv.example/ru'],
            ['com_example_tv', 'com.example.tv'],
        ]);
    });

    it('creates one button for the same entry listed twice', () => {
        assert.deepEqual(ids(['Netflix', 'a'], ['Netflix', 'a ']), [['Netflix', 'a']]);
    });

    it('returns entries for which no id is possible', () => {
        const app = { name: 'ТВ', link: '…' };
        const { byId, withoutId } = assignAppIds([app], toId);
        assert.equal(byId.size, 0);
        assert.deepEqual(withoutId, [app]);
    });
});
