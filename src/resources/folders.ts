import type { RequestOptions, Transport } from "../core.js";
import { PageIterator } from "../pagination.js";
import type { CreateFolderParams, Folder, FoldersPage, PageParams } from "../types.js";

/** Folders (org-level keys only: a folder-level key gets 403 `project_key_forbidden`). */
export class Folders {
  readonly #t: Transport;

  constructor(transport: Transport) {
    this.#t = transport;
  }

  /** One page of folders, Default first: `GET /folders`. */
  listPage(params: PageParams = {}, options?: RequestOptions): Promise<FoldersPage> {
    return this.#t.json<FoldersPage>("GET", "/folders", { ...options, query: { limit: params.limit, cursor: params.cursor } });
  }

  /** Every folder, page by page. */
  list(params: PageParams = {}, options?: RequestOptions): PageIterator<Folder> {
    const { cursor, ...rest } = params;
    return new PageIterator(async (c) => {
      const page = await this.listPage({ ...rest, cursor: c }, options);
      return { items: page.folders, pagination: page.pagination };
    }, cursor);
  }

  /** Create a folder: `POST /folders`. 409 `project_name_taken` if the name is in use. Never retried. */
  create(params: CreateFolderParams, options?: RequestOptions): Promise<Folder> {
    return this.#t.json<Folder>("POST", "/folders", { ...options, body: { name: params.name } });
  }
}
