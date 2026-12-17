export interface BlobAdapter {
  upload(key: string, body: Buffer, contentType: string): Promise<string>;
  signedUrl(key: string, expiresInSeconds: number): Promise<string>;
}
