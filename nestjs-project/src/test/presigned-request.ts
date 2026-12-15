import { request, type IncomingHttpHeaders } from 'node:http';

export interface PresignedResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export interface PresignedRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer;
}

export function presignedRequest(
  url: string,
  init: PresignedRequestInit = {},
): Promise<PresignedResponse> {
  const target = new URL(url);
  const internal = new URL(process.env.S3_ENDPOINT ?? 'http://minio:9000');
  const headers: Record<string, string> = {
    ...init.headers,
    host: target.host,
  };
  if (init.body) {
    headers['content-length'] = String(init.body.length);
  }

  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: internal.hostname,
        port: internal.port,
        method: init.method ?? 'GET',
        path: `${target.pathname}${target.search}`,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}
