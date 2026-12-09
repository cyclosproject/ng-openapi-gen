import { firstValueFrom } from 'rxjs';
import { filterPaths } from '../lib/ng-openapi-gen';
import options from './openapi32-methods.config.json';
import spec from './openapi32-methods.json';
import { createHttpClient, generate, load, startServer, typeCheck } from './openapi32-utils';

const gen = generate(spec, options);

describe('OpenAPI 3.2 query and additionalOperations', () => {
  it('reads the operations, skipping invalid ones', () => {
    expect([...gen.operations.keys()].sort()).toEqual(['linkPets', 'petsIdCopy', 'purgePets', 'queryPets']);
  });

  it('generates code which compiles', () => {
    expect(typeCheck(gen, `
      import { Api } from './api';
      import { queryPets } from './fn/pets/query-pets';
      import { Pet } from './models/pet';
      export const use = async (api: Api): Promise<Pet[]> => api.invoke(queryPets, { body: { name: 'a' } });
    `)).toEqual([]);
  }, 60000);

  it('sends the declared methods and bodies', async () => {
    const server = await startServer();
    try {
      const http = createHttpClient();
      const { queryPets } = await load(gen, 'fn/pets/query-pets');
      const { petsIdCopy } = await load(gen, 'fn/pets/pets-id-copy');
      const { purgePets } = await load(gen, 'fn/admin/purge-pets');
      const { linkPets } = await load(gen, 'fn/admin/link-pets');

      await firstValueFrom(queryPets(http, server.url, { body: { name: 'a' } }));
      await firstValueFrom(petsIdCopy(http, server.url, { id: '7' }));
      await firstValueFrom(purgePets(http, server.url, { body: { name: 'b' } }));
      await firstValueFrom(linkPets(http, server.url));

      expect(server.requests.map(r => [r.method, r.url, r.body])).toEqual([
        ['QUERY', '/pets', '{"name":"a"}'],
        ['COPY', '/pets/7', ''],
        ['PURGE', '/pets', '{"name":"b"}'],
        ['LINK', '/pets', '']
      ]);
      expect(server.requests[0].headers['content-type']).toBe('application/json');
    } finally {
      await server.close();
    }
  });

  it('filters query and additionalOperations by tag', () => {
    const paths = filterPaths(spec.paths as any, ['admin']) as any;
    expect(Object.keys(paths['/pets'].additionalOperations)).toEqual(['POST', 'CONNECT']);
    expect(paths['/pets'].query).toBeDefined();

    const onlyAdmin = filterPaths(spec.paths as any, [], [], ['admin']) as any;
    expect(onlyAdmin['/pets'].query).toBeUndefined();
    expect(Object.keys(onlyAdmin['/pets'].additionalOperations)).toEqual(['PURGE', 'Link', 'POST', 'CONNECT']);
    expect(onlyAdmin['/pets/{id}']).toBeUndefined();
  });
});
