export interface AIGatewayAdapter {
  complete(prompt: string, options?: { model?: string; tools?: string[] }): Promise<string>;
  stream(prompt: string): Promise<AsyncIterable<string>>;
}
