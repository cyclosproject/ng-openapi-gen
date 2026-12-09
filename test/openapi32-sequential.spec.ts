import { firstValueFrom, retry, take, toArray } from 'rxjs';
import options from './openapi32-sequential.config.json';
import spec from './openapi32-sequential.json';
import { createHttpClient, generate, load, read, startServer, typeCheck } from './openapi32-utils';

const gen = generate(spec, options);

describe('OpenAPI 3.2 sequential media types', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  const http = createHttpClient();

  beforeEach(async () => server = await startServer());
  afterEach(() => server.close());

  /** Answers with the given chunks, waiting for `next` before each following one */
  function respondInChunks(contentType: string, chunks: string[], next: () => Promise<unknown>, status = 200) {
    server.respond = async response => {
      response.statusCode = status;
      response.setHeader('Content-Type', contentType);
      for (let i = 0; i < chunks.length; i++) {
        if (i > 0) {
          await next();
        }
        response.write(chunks[i]);
      }
      response.end();
    };
  }
  const pause = () => new Promise(resolve => setTimeout(resolve, 20));

  it('generates array and item types which compile', () => {
    expect(read(gen, 'fn/logs/tail-logs.ts')).toContain('Observable<StrictHttpResponse<Array<LogEntry>>>');
    expect(read(gen, 'fn/logs/read-logs.ts')).toContain('Observable<StrictHttpResponse<Log>>');
    expect(typeCheck(gen, `
      import { Observable } from 'rxjs';
      import { Api } from './api';
      import { readLogs$Stream } from './fn/logs/read-logs';
      import { tailLogs, tailLogs$Stream } from './functions';
      import { Event } from './models/event';
      import { LogEntry } from './models/log-entry';
      import { LogsService } from './services/logs.service';
      export const all = (api: Api): Promise<LogEntry[]> => api.invoke(tailLogs);
      export const each = (api: Api): Observable<LogEntry> => api.invoke$Stream(tailLogs$Stream);
      export const read = (api: Api): Observable<LogEntry> => api.invoke$Stream(readLogs$Stream);
      export const events = (service: LogsService): Observable<Event> => service.watchEvents$Stream();
    `)).toEqual([]);
  }, 60000);

  it('resolves with all items once the response ends', async () => {
    const { tailLogs } = await load(gen, 'fn/logs/tail-logs');
    server.respond = response => {
      response.setHeader('Content-Type', 'application/jsonl');
      response.end('{"message":"a"}\r\n\n{"message":"b"}');
    };
    const result: any = await firstValueFrom(tailLogs(http, server.url));
    expect(result.body).toEqual([{ message: 'a' }, { message: 'b' }]);
    expect(server.requests[0].headers['accept']).toBe('application/jsonl');
  });

  it('emits each item before the response ends', async () => {
    const { tailLogs$Stream } = await load(gen, 'fn/logs/tail-logs');
    let received: () => void;
    let firstItem = new Promise<void>(resolve => received = resolve);
    // The second item is only sent once the first one was received, so a buffering client would hang
    respondInChunks('application/jsonl', ['{"message":"a"}\n{"mess', 'age":"b"}\n'], () => firstItem);
    const items: unknown[] = [];
    await new Promise<void>((resolve, reject) => tailLogs$Stream(http, server.url).subscribe({
      next: (item: unknown) => {
        items.push(item);
        received();
        firstItem = Promise.resolve();
      },
      error: reject,
      complete: resolve
    }));
    expect(items).toEqual([{ message: 'a' }, { message: 'b' }]);
  });

  it('parses Server-Sent Events split in any place', async () => {
    const { watchEvents$Stream } = await load(gen, 'fn/logs/watch-events');
    respondInChunks('text/event-stream', [
      ': comment\r', '\nevent: add\r\ndata: first\r\ndata:  second\r\nunknown: x\r\n\r',
      '\nid: 2\nretry: 5\ndata: {"a":1}\n\nretry: nope\n\n', 'data: not terminated\n'
    ], pause);
    const events = await firstValueFrom(watchEvents$Stream(http, server.url).pipe(toArray()));
    expect(events).toEqual([
      { event: 'add', data: 'first\n second' },
      { id: '2', retry: 5, data: '{"a":1}' }
    ]);
  });

  it('parses JSON text sequences, skipping invalid texts', async () => {
    const { sequenceLogs$Stream } = await load(gen, 'fn/logs/sequence-logs');
    respondInChunks('application/json-seq', ['\x1e{\n"message":', '"a"\n}\n\x1e{"mess\x1e', '{"message":"b"}\n\x1e12'], pause);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const items = await firstValueFrom(sequenceLogs$Stream(http, server.url).pipe(toArray()));
    expect(items).toEqual([{ message: 'a' }, { message: 'b' }]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('gives the same items however the text is split', async () => {
    const { SequentialParser: parserClass } = await load(gen, 'sequential');
    const contents: [string, string][] = [
      ['json-lines', '{"a":1}\r\n[2]\n"three"'],
      ['json-seq', '\x1e{"a":1}\n\x1e[2]\n\x1e"three"\n'],
      ['event-stream', 'data: 1\r\n\r\ndata: 2\r\rdata: 3\n\n']
    ];
    for (const [format, content] of contents) {
      const parser = new parserClass(format);
      const items = [...content].flatMap(char => parser.push(char, false));
      items.push(...parser.push('', true));
      expect(items).toEqual(new parserClass(format).push(content, true));
      expect(items.length).toBe(3);
    }
  });

  it('reports error responses instead of reading items from them', async () => {
    const { tailLogs$Stream } = await load(gen, 'fn/logs/tail-logs');
    respondInChunks('text/plain', ['not json\n', 'at all'], pause, 500);
    await expect(firstValueFrom(tailLogs$Stream(http, server.url))).rejects.toMatchObject({ status: 500 });
  });

  it('starts over when an interceptor sends the request again', async () => {
    const { tailLogs$Stream } = await load(gen, 'fn/logs/tail-logs');
    let attempt = 0;
    server.respond = response => {
      response.setHeader('Content-Type', 'application/jsonl');
      if (attempt++ === 0) {
        // The first attempt fails in the middle of an item
        response.write('{"message":"a"}\n{"mess');
        setTimeout(() => response.destroy(), 50);
      } else {
        response.end('{"message":"c"}\n');
      }
    };
    const retrying = createHttpClient((request, next) => next.handle(request).pipe(retry(1)));
    const items = await firstValueFrom(tailLogs$Stream(retrying, server.url).pipe(toArray()));
    expect(items).toEqual([{ message: 'a' }, { message: 'c' }]);
  });

  it('aborts the request when unsubscribed', async () => {
    const { tailLogs$Stream } = await load(gen, 'fn/logs/tail-logs');
    let closed: Promise<void> | undefined;
    server.respond = response => {
      closed = new Promise(resolve => response.on('close', resolve));
      response.setHeader('Content-Type', 'application/jsonl');
      response.write('{"message":"a"}\n');
    };
    expect(await firstValueFrom(tailLogs$Stream(http, server.url).pipe(take(1)))).toEqual({ message: 'a' });
    await closed;
  });

  it('serializes request bodies in the sequential format', async () => {
    const { uploadLogs } = await load(gen, 'fn/logs/upload-logs');
    const { uploadSequence } = await load(gen, 'fn/logs/upload-sequence');
    const { publishEvents } = await load(gen, 'fn/logs/publish-events');
    await firstValueFrom(uploadLogs(http, server.url, { body: [{ message: 'a' }, { message: 'b' }] }));
    await firstValueFrom(uploadSequence(http, server.url, { body: [{ message: 'a' }] }));
    server.respond = response => response.end('{"message":"ok"}\n');
    const result: any = await firstValueFrom(publishEvents(http, server.url, { body: [{ event: 'e', id: '1', data: 'x\ny' }, { data: 'z' }] }));

    expect(server.requests.map(r => [r.headers['content-type'], r.body])).toEqual([
      ['application/jsonl', '{"message":"a"}\n{"message":"b"}\n'],
      ['application/json-seq', '\x1e{"message":"a"}\n'],
      ['text/event-stream', 'event: e\nid: 1\ndata: x\ndata: y\n\ndata: z\n\n']
    ]);
    expect(result.body).toEqual([{ message: 'ok' }]);
  });
});
