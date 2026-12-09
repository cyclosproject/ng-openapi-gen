import options from './openapi32-discriminator.config.json';
import spec from './openapi32-discriminator.json';
import { generate, read, typeCheck } from './openapi32-utils';

const gen = generate(spec, options);

describe('OpenAPI 3.2 discriminator defaultMapping', () => {
  it('narrows mapped schemas, but not the default one', () => {
    expect(read(gen, 'models/cat.ts')).toContain('\'petType\': \'cat\'');
    expect(read(gen, 'models/dog.ts')).toContain('\'petType\': \'dog\'');
    expect(read(gen, 'models/other-pet.ts')).not.toContain('\'petType\'');
  });

  it('allows the default schema without the discriminating property or with any other value', () => {
    expect(typeCheck(gen, `
      import { Cat } from './models/cat';
      import { OtherPet } from './models/other-pet';
      export const unknown: OtherPet = { name: 'a' };
      export const unmapped: OtherPet = { name: 'a', petType: 'lizard' };
      // @ts-expect-error mapped schemas keep their value
      export const wrong: Cat = { name: 'a', petType: 'dog' };
    `)).toEqual([]);
  }, 60000);
});
