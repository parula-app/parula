/** The error response of the Google REST APIs, e.g. Drive and Calendar.
 * <https://cloud.google.com/apis/design/errors#http_mapping> and the older form with `errors`
 * <https://developers.google.com/workspace/drive/api/guides/handle-errors> */
export interface TGoogleErrorResponse {
  error: {
    code: number;
    message: string;
    status?: string;
    errors?: {
      domain?: string;
      reason?: string;
      message?: string;
    }[];
    /** e.g. `google.rpc.RetryInfo` with `retryDelay: "1.5s"` <https://github.com/googleapis/googleapis/blob/master/google/rpc/error_details.proto> */
    details?: {
      "@type": string;
      retryDelay?: string;
    }[];
  };
}

/** A page of a list, e.g. `files.list`, `changes.list` or `events.list` */
export interface TGooglePage {
  /** More items. Pass it as `pageToken` to get the next page. */
  nextPageToken?: string;
}
