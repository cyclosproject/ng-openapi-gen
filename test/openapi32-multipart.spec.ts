import { firstValueFrom } from 'rxjs';
import options from './openapi32-multipart.config.json';
import spec from './openapi32-multipart.json';
import { ReceivedRequest, createHttpClient, generate, load, read, startServer, typeCheck } from './openapi32-utils';

const gen = generate(spec, options);

/** Replaces the random boundary */
function normalize(request: ReceivedRequest) {
  const contentType = request.headers['content-type']!;
  const boundary = /boundary=(.+)$/.exec(contentType)![1];
  return {
    type: contentType.replace(boundary, 'B'),
    body: request.body.split(boundary).join('B')
  };
}

describe('OpenAPI 3.2 positional multipart', () => {
  it('types request bodies as arrays and responses as Blob', () => {
    expect(read(gen, 'fn/upload/download.ts')).toContain('StrictHttpResponse<Blob>');
    expect(typeCheck(gen, `
      import { UploadMixed$Params } from './fn/upload/upload-mixed';
      import { UploadNotes$Params } from './fn/upload/upload-notes';
      export const mixed: UploadMixed$Params = { body: [{ author: 'a' }, new Blob([]), { text: 'b' }] };
      export const notes: UploadNotes$Params = { body: [{ text: 'a' }] };
      // @ts-expect-error the first part is the metadata
      export const wrong: UploadMixed$Params = { body: ['a', new Blob([])] };
    `)).toEqual([]);
  }, 60000);

  it('sends one part per item, with the content type of its encoding', async () => {
    const server = await startServer();
    try {
      const http = createHttpClient();
      const { uploadMixed } = await load(gen, 'fn/upload/upload-mixed');
      const { uploadNotes } = await load(gen, 'fn/upload/upload-notes');
      const { uploadNested } = await load(gen, 'fn/upload/upload-nested');
      const { uploadOrdered } = await load(gen, 'fn/upload/upload-ordered');

      const image = new Blob(['png'], { type: 'image/png' });
      await firstValueFrom(uploadMixed(http, server.url, { body: [{ author: 'a' }, image, { text: 'b' }] }));
      await firstValueFrom(uploadNotes(http, server.url, { body: [{ text: 'c' }] }));
      await firstValueFrom(uploadNested(http, server.url, { body: [{}, ['1,2']] }));
      await firstValueFrom(uploadOrdered(http, server.url, { body: [{ author: 'a' }, 'Title'] }));

      const [mixed, notes, nested, ordered] = server.requests.map(normalize);
      expect(mixed.type).toBe('multipart/mixed; boundary=B');
      expect(mixed.body).toBe('--B\r\nContent-Type: application/json\r\n\r\n{"author":"a"}\r\n'
        + '--B\r\nContent-Type: image/png\r\n\r\npng\r\n'
        + '--B\r\nContent-Type: application/vnd.note+json\r\n\r\n{"text":"b"}\r\n'
        + '--B--\r\n');
      expect(notes.body).toBe('--B\r\nContent-Type: application/json\r\n\r\n{"text":"c"}\r\n--B--\r\n');

      const inner = /boundary=(part-[\w-]+)/.exec(nested.body)![1];
      expect(nested.body.split(inner).join('I')).toBe('--B\r\nContent-Type: application/json\r\n\r\n{}\r\n'
        + '--B\r\nContent-Type: multipart/mixed; boundary=I\r\n\r\n'
        + '--I\r\nContent-Type: text/csv\r\n\r\n1,2\r\n--I--\r\n\r\n'
        + '--B--\r\n');

      expect(ordered.type).toBe('multipart/form-data; boundary=B');
      expect(ordered.body).toBe('--B\r\nContent-Disposition: form-data; name="metadata"\r\nContent-Type: application/json\r\n\r\n{"author":"a"}\r\n'
        + '--B\r\nContent-Disposition: form-data; name="title"\r\nContent-Type: text/plain\r\n\r\nTitle\r\n'
        + '--B--\r\n');
    } finally {
      await server.close();
    }
  });
});
