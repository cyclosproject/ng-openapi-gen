import { firstValueFrom } from 'rxjs';
import options from './openapi32-querystring.config.json';
import spec from './openapi32-querystring.json';
import { createHttpClient, generate, load, startServer, typeCheck } from './openapi32-utils';

const gen = generate(spec, options);

describe('OpenAPI 3.2 querystring parameters', () => {
  it('generates typed parameters which compile', () => {
    expect(typeCheck(gen, `
      import { SearchForm$Params } from './fn/search/search-form';
      import { SearchJson$Params } from './fn/search/search-json';
      import { SearchPath$Params } from './fn/search/search-path';
      export const form: SearchForm$Params = { search: { name: 'a', ids: [1], owner: { city: 'b' } } };
      export const json: SearchJson$Params = { filter: { numbers: [1], flag: null } };
      export const path: SearchPath$Params = { querystring: '$.a' };
      // @ts-expect-error the querystring is typed by its schema
      export const wrong: SearchForm$Params = { search: { ids: ['a'] } };
    `)).toEqual([]);
  }, 60000);

  it('sends the whole query string according to the media type', async () => {
    const server = await startServer();
    try {
      const http = createHttpClient();
      const { searchForm } = await load(gen, 'fn/search/search-form');
      const { searchJson } = await load(gen, 'fn/search/search-json');
      const { searchPath } = await load(gen, 'fn/search/search-path');
      const { searchRaw } = await load(gen, 'fn/search/search-raw');

      await firstValueFrom(searchForm(http, server.url, { search: { name: 'a + b&c', ids: [1, 2], tags: ['x', 'y'], owner: { city: 'z' } } }));
      await firstValueFrom(searchJson(http, server.url, { filter: { numbers: [1, 2], flag: null } }));
      await firstValueFrom(searchPath(http, server.url, { querystring: '$.a.b[1:1]' }));
      await firstValueFrom(searchPath(http, server.url));
      // The form media type is already query string ready, so a serialized form is sent as it is
      await firstValueFrom(searchRaw(http, server.url, { raw: 'a=1&b=two+words' }));

      expect(server.requests.map(r => r.url)).toEqual([
        '/form?name=a%20%2B%20b%26c&ids=1&ids=2&tags=x%7Cy&owner=%7B%22city%22%3A%22z%22%7D',
        '/json?%7B%22numbers%22%3A%5B1%2C2%5D%2C%22flag%22%3Anull%7D',
        '/path?%24.a.b%5B1%3A1%5D',
        '/path',
        '/raw?a=1&b=two+words'
      ]);
    } finally {
      await server.close();
    }
  });
});
