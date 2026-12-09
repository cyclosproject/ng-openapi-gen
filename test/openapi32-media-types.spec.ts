import { firstValueFrom } from 'rxjs';
import options from './openapi32-media-types.config.json';
import spec from './openapi32-media-types.json';
import { createHttpClient, generate, load, startServer, typeCheck } from './openapi32-utils';

const gen = generate(spec, options);

describe('OpenAPI 3.2 components.mediaTypes', () => {
  it('keeps the models used through referenced media types', () => {
    expect([...gen.models.keys()].sort()).toEqual(['Pet', 'PetFilter']);
  });

  it('types parameters, bodies and responses', () => {
    expect(typeCheck(gen, `
      import { Observable } from 'rxjs';
      import { Api } from './api';
      import { addPet, addPet$Stream, AddPet$Params } from './fn/pets/add-pet';
      import { findPets, FindPets$Params } from './fn/pets/find-pets';
      import { Pet } from './models/pet';
      export const find = (api: Api): Promise<Pet[]> => api.invoke(findPets, { filter: { name: 'a' } });
      export const add = (api: Api): Promise<Pet[]> => api.invoke(addPet, { body: { name: 'a' } });
      export const each = (api: Api): Observable<Pet> => api.invoke$Stream(addPet$Stream, { body: { name: 'a' } });
      // @ts-expect-error the body is a Pet
      export const wrongBody: AddPet$Params = { body: {} };
      // @ts-expect-error the filter is typed
      export const wrongFilter: FindPets$Params = { filter: { name: 1 } };
    `)).toEqual([]);
  }, 60000);

  it('uses the referenced media type to serialize', async () => {
    const server = await startServer();
    try {
      const { findPets } = await load(gen, 'fn/pets/find-pets');
      await firstValueFrom(findPets(createHttpClient(), server.url, { filter: { name: 'a' } }));
      expect(server.requests[0].url).toBe('/pets?%7B%22name%22%3A%22a%22%7D');
    } finally {
      await server.close();
    }
  });
});
