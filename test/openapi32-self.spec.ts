import { firstValueFrom } from 'rxjs';
import options from './openapi32-self.config.json';
import spec from './openapi32-self.json';
import { createHttpClient, generate, load, read, startServer, typeCheck } from './openapi32-utils';

describe('OpenAPI 3.2 $self', () => {
  it('resolves references through the $self URI', async () => {
    const original = JSON.stringify(spec);
    const gen = generate(spec, options);
    expect(JSON.stringify(spec)).toBe(original);

    expect([...gen.models.keys()].sort()).toEqual(['Cat', 'Owner', 'Pet']);
    expect(read(gen, 'models/cat.ts')).toContain('\'petType\': \'cat\'');
    expect(gen.operations.get('listPets')!.security[0][0].name).toBe('X-Token');
    expect(typeCheck(gen, `
      import { Api } from './api';
      import { listPets } from './fn/pets/list-pets';
      import { Pet } from './models/pet';
      export const list = (api: Api): Promise<Pet[]> => api.invoke(listPets, { limit: 1 });
    `)).toEqual([]);

    const server = await startServer();
    try {
      const { listPets } = await load(gen, 'fn/pets/list-pets');
      await firstValueFrom(listPets(createHttpClient(), server.url, { limit: 3 }));
      expect(server.requests[0].url).toBe('/pets?limit=3');
    } finally {
      await server.close();
    }
  }, 60000);

  it('resolves a relative $self', () => {
    const relative = JSON.parse(JSON.stringify(spec).split('https://example.com/api/openapi').join('/api/openapi'));
    expect(relative.$self).toBe('/api/openapi');
    const gen = generate(relative, { ...options, output: 'out/openapi32-self-relative' });
    expect([...gen.models.keys()].sort()).toEqual(['Cat', 'Owner', 'Pet']);
  });

  it('does not treat references to other documents as local', () => {
    const other = { ...spec, $self: 'https://example.com/api/another' };
    expect(() => generate(other, { ...options, output: 'out/openapi32-self-other' })).toThrow(/Couldn't resolve reference/);
  });
});
