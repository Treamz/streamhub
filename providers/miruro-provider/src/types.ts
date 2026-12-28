export interface QueryRequest {
  query?: string;
  imdb?: string;
  href?: string;
  type?: 'movie' | 'series' | 'any';
  year?: number;
  season?: number;
  episode?: number;
  limit?: number;
}

export interface Subtitle {
  url: string;
  lang?: string;
  label?: string;
}

export interface Stream {
  id: string;
  title?: string;
  url: string;
  quality?: string;
  source?: string;
  subtitles?: Subtitle[];
  behaviorHints?: {
    notWebReady?: boolean;
    proxyHeaders?: { request?: Record<string, string> };
  };
}

export interface Item {
  id: string;
  title: string;
  type: 'movie' | 'series';
  year?: number;
  imdb?: string;
  overview?: string;
  poster?: string;
  streams?: Stream[];
}

export type Track = 'sub' | 'dub' | 'ssub';

export interface WatchSource {
  id: string;
  slug: string;
  season?: number;
  episode?: number;
  audio?: 'sub' | 'dub';
}
