import { NgOpenApiGen } from '../lib/ng-openapi-gen';
import options from './enums.config.json';
import enumsSpec from './enums.json';
import * as fs from 'fs';
import { Options } from '../lib/options';
import { OpenAPIObject } from '../lib/openapi-typings';

const spec = enumsSpec as unknown as OpenAPIObject;

describe('Test enum generation', () => {

  it('default enum style', () => {
    const genDefault = new NgOpenApiGen(spec, {
      ...options,
      output: 'out/enumStyle/default/'
    } as Options);
    genDefault.generate();
    const fileContents = fs.readFileSync(fs.realpathSync(`${genDefault.outDir}/models/flavor-enum.ts`));
    expect(/export type FlavorEnum = 'vanilla' | 'StrawBerry' | 'cookie dough' | 'Chocolate Chip' | 'butter_pecan' | 'COKE light';/.test(fileContents.toString())).toBe(true);
  });

  it('enum style "alias"', () => {
    const genAlias = new NgOpenApiGen(spec, {
      ...options,
      output: 'out/enumStyle/alias/',
      enumStyle: 'alias'
    } as Options);
    genAlias.generate();
    const fileContents = fs.readFileSync(fs.realpathSync(`${genAlias.outDir}/models/flavor-enum.ts`));
    expect(/export type FlavorEnum = 'vanilla' | 'StrawBerry' | 'cookie dough' | 'Chocolate Chip' | 'butter_pecan' | 'COKE light';/.test(fileContents.toString())).toBe(true);
  });

  it('enum style "upper"', () => {
    const genUpper = new NgOpenApiGen(spec, {
      ...options,
      output: 'out/enumStyle/upper/',
      enumStyle: 'upper'
    } as Options);
    genUpper.generate();
    const fileContents = fs.readFileSync(fs.realpathSync(`${genUpper.outDir}/models/flavor-enum.ts`));
    expect(/VANILLA = 'vanilla'/.test(fileContents.toString())).toBe(true);
    expect(/STRAW_BERRY = 'StrawBerry'/.test(fileContents.toString())).toBe(true);
    expect(/COOKIE_DOUGH = 'cookie dough'/.test(fileContents.toString())).toBe(true);
    expect(/CHOCOLATE_CHIP = 'Chocolate Chip'/.test(fileContents.toString())).toBe(true);
    expect(/BUTTER_PECAN = 'butter_pecan'/.test(fileContents.toString())).toBe(true);
    expect(/COKE_LIGHT = 'COKE light'/.test(fileContents.toString())).toBe(true);
  });

  it('enum style "pascal"', () => {
    const genPascal = new NgOpenApiGen(spec, {
      ...options,
      output: 'out/enumStyle/pascal/',
      enumStyle: 'pascal'
    } as Options);
    genPascal.generate();
    const fileContents = fs.readFileSync(fs.realpathSync(`${genPascal.outDir}/models/flavor-enum.ts`));
    expect(/Vanilla = 'vanilla'/.test(fileContents.toString())).toBe(true);
    expect(/StrawBerry = 'StrawBerry'/.test(fileContents.toString())).toBe(true);
    expect(/CookieDough = 'cookie dough'/.test(fileContents.toString())).toBe(true);
    expect(/ChocolateChip = 'Chocolate Chip'/.test(fileContents.toString())).toBe(true);
    expect(/ButterPecan = 'butter_pecan'/.test(fileContents.toString())).toBe(true);
    expect(/CokeLight = 'COKE light'/.test(fileContents.toString())).toBe(true);
  });

  it('enum style "ignorecase"', () => {
    const genIgnorecase = new NgOpenApiGen(spec, {
      ...options,
      output: 'out/enumStyle/ignorecase/',
      enumStyle: 'ignorecase'
    } as Options);
    genIgnorecase.generate();
    const fileContents = fs.readFileSync(fs.realpathSync(`${genIgnorecase.outDir}/models/flavor-enum.ts`));
    expect(/vanilla = 'vanilla'/.test(fileContents.toString())).toBe(true);
    expect(/StrawBerry = 'StrawBerry'/.test(fileContents.toString())).toBe(true);
    expect(/cookie_dough = 'cookie dough'/.test(fileContents.toString())).toBe(true);
    expect(/Chocolate_Chip = 'Chocolate Chip'/.test(fileContents.toString())).toBe(true);
    expect(/butter_pecan = 'butter_pecan'/.test(fileContents.toString())).toBe(true);
    expect(/COKE_light = 'COKE light'/.test(fileContents.toString())).toBe(true);
  });

  it('x-enum-descriptions as member comments', () => {
    const gen = new NgOpenApiGen(spec, {
      ...options,
      output: 'out/enumStyle/descriptions/',
      enumStyle: 'upper',
      ignoreUnusedModels: false
    } as Options);
    gen.generate();
    const read = (file: string) => fs.readFileSync(fs.realpathSync(`${gen.outDir}/models/${file}`)).toString();

    // Map form of x-enum-descriptions; BAN has no description, so no comment
    const userStatus = read('user-status.ts');
    expect(userStatus).toContain(' * User account activated\n   */\n  ON = \'ON\',');
    expect(userStatus).toContain(' * User account deactivated\n   */\n  OFF = \'OFF\',');
    expect(userStatus).toContain('\n  BAN = \'BAN\'\n');

    // Array form of x-enum-descriptions, aligned with the enum values
    const priority = read('priority.ts');
    expect(priority).toContain(' * Can wait\n   */\n  Low = 1,');
    expect(priority).toContain(' * Should be done soon\n   */\n  Medium = 2,');
    expect(priority).toContain(' * Do it now\n   */\n  High = 3\n');

    // Map form of x-enumDescriptions (Redocly spelling)
    const accountState = read('account-state.ts');
    expect(accountState).toContain(' * The account can be used\n   */\n  ACTIVE = \'active\',');
    expect(accountState).toContain(' * The account is temporarily blocked\n   */\n  SUSPENDED = \'suspended\'\n');

    // Array form of x-enumDescriptions (NSwag spelling)
    const spiceLevel = read('spice-level.ts');
    expect(spiceLevel).toContain(' * Barely spicy\n   */\n  MILD = \'mild\',');
    expect(spiceLevel).toContain(' * Very spicy\n   */\n  HOT = \'hot\'\n');
  });

  it('x-enum-descriptions in the model comment for the alias style', () => {
    const gen = new NgOpenApiGen(spec, {
      ...options,
      output: 'out/enumStyle/descriptions-alias/',
      ignoreUnusedModels: false
    } as Options);
    gen.generate();
    const read = (file: string) => fs.readFileSync(fs.realpathSync(`${gen.outDir}/models/${file}`)).toString();

    const userStatus = read('user-status.ts');
    expect(userStatus).toContain(' * Indicates the status of the user account\n *\n * - `ON`: User account activated\n * - `OFF`: User account deactivated\n */');
    expect(userStatus).toContain('export type UserStatus = \'ON\' | \'OFF\' | \'BAN\';');
    expect(userStatus).not.toContain('`BAN`');

    const priority = read('priority.ts');
    expect(priority).toContain(' * - `1`: Can wait\n * - `2`: Should be done soon\n * - `3`: Do it now\n */');
  });

});
