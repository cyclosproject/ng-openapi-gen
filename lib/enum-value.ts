import { ensureNotReserved, enumName, jsString, tsLiteral } from './gen-utils';
import { Options } from './options';

/**
 * Represents a possible enumerated value
 */
export class EnumValue {
  name: string;
  value: string;
  description: string;

  constructor(public type: string, name: string | undefined, description: string | undefined, _value: any, public options: Options) {
    const value = String(_value);
    const providedName = name == null ? '' : String(name);
    const initialName = providedName || enumName(value, options);
    const memberName = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(initialName)
      ? initialName
      : enumName(initialName || value, options);
    this.name = ensureNotReserved(memberName || '_');
    this.description = description || this.name;
    if (this.description === '') {
      this.description = this.name;
    }
    if (type === 'string') {
      this.value = jsString(value);
    } else {
      this.value = tsLiteral(_value);
    }
  }
}
