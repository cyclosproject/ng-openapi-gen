import { firstValueFrom } from 'rxjs';
import options from './openapi32-spec-examples.config.json';
import spec from './openapi32-spec-examples.json';
import { createHttpClient, generate, load, read, startServer, typeCheck } from './openapi32-utils';

// A description made of the examples of the OpenAPI 3.2.0 specification
const gen = generate(spec, options);

describe('OpenAPI 3.2 specification examples', () => {
  it('generates code which compiles', () => {
    expect(read(gen, 'fn/pets/pet-kind.ts')).toContain('MyResponseType');
    expect(read(gen, 'models/other-pet.ts')).not.toContain('\'petType\': \'');
    expect(read(gen, 'services/logs.service.ts')).toContain('Log entries');
    expect(read(gen, 'fn/pets/copy-pets-by-id.ts')).toContain('\'COPY\'');
    expect(read(gen, 'fn/uploads/upload-page.ts')).toContain('\'multipart/related; type=text/html\'');
    expect(typeCheck(gen, `
      import { HttpClient } from '@angular/common/http';
      import { Observable } from 'rxjs';
      import { addEvents$Stream } from './fn/events/add-events';
      import { Event } from './models/event';
      import { MyResponseType } from './models/my-response-type';
      export const events = (http: HttpClient): Observable<Event> =>
        addEvents$Stream(http, '', { body: [{ event: 'addJson', data: '{"foo":42}' }] });
      export const unknownPet: MyResponseType = { petType: 'Hamster' };
      export const noPetType: MyResponseType = {};
    `)).toEqual([]);
  }, 60000);

  it('reads the example streams as their JSON Lines equivalent', async () => {
    const { SequentialParser: parserClass } = await load(gen, 'sequential');
    // The example omits the empty line which ends the last event, without which it would be discarded
    const events = 'event: addString\ndata: This data is formatted\ndata: across two lines\nretry: 5\n\n'
      + 'event: addInt64\ndata: 1234.5678\nunknownField: this is ignored\n\n'
      + ': This is a comment\nevent: addJSON\ndata: {"foo": 42}\n\n';
    expect(new parserClass('event-stream').push(events, true)).toEqual([
      { event: 'addString', data: 'This data is formatted\nacross two lines', retry: 5 },
      { event: 'addInt64', data: '1234.5678' },
      { event: 'addJSON', data: '{"foo": 42}' }
    ]);

    const logs = '\x1e{\n  "timestamp": "1985-04-12T23:20:50.52Z",\n  "level": 1,\n  "message": "Hi!"\n}\n'
      + '\x1e{\n  "timestamp": "1985-04-12T23:20:51.37Z",\n  "level": 1,\n  "message": "Bye!"\n}\n';
    expect(new parserClass('json-seq').push(logs, true).map((l: any) => l.message)).toEqual(['Hi!', 'Bye!']);
  });

  it('sends the example querystrings and events', async () => {
    const server = await startServer();
    try {
      const http = createHttpClient();
      const { searchForm } = await load(gen, 'fn/search/search-form');
      const { searchJson } = await load(gen, 'fn/search/search-json');
      const { searchJsonPath } = await load(gen, 'fn/search/search-json-path');
      const { addEvents } = await load(gen, 'fn/events/add-events');
      await firstValueFrom(searchForm(http, server.url, { form: { foo: 'a + b', bar: true } }));
      await firstValueFrom(searchJson(http, server.url, { json: { numbers: [1, 2], flag: null } }));
      await firstValueFrom(searchJsonPath(http, server.url, { selector: '$.a.b[1:1]' }));
      server.respond = response => response.end('');
      await firstValueFrom(addEvents(http, server.url, {
        body: [
          { event: 'addString', data: 'This data is formatted\nacross two lines', retry: 5 },
          { event: 'addInt64', data: '1234.5678' }
        ]
      }));

      expect(server.requests.map(r => r.url)).toEqual([
        // The example uses + for spaces, which %20 is equivalent to
        '/search/form?foo=a%20%2B%20b&bar=true',
        '/search/json?%7B%22numbers%22%3A%5B1%2C2%5D%2C%22flag%22%3Anull%7D',
        '/search/jsonpath?%24.a.b%5B1%3A1%5D',
        '/events'
      ]);
      expect(server.requests[3].headers['content-type']).toBe('text/event-stream');
      expect(server.requests[3].body).toBe('event: addString\nretry: 5\ndata: This data is formatted\ndata: across two lines\n\n'
        + 'event: addInt64\ndata: 1234.5678\n\n');
    } finally {
      await server.close();
    }
  });
});
