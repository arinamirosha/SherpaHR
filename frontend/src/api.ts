import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class Api {
  userId = 1;

  async request<T>(
    path: string,
    method = 'GET',
    data?: unknown,
    query?: Record<string, string | number | boolean>,
  ): Promise<T> {
    let url = `/api${path}`;
    if (query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) params.set(key, String(value));
      url += `?${params.toString()}`;
    }
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Demo-User': String(this.userId) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Ошибка ${response.status}`);
    return result.data as T;
  }
}
