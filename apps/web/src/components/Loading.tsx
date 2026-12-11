"use client";

import { sx } from "@/lib/sx";
import { Skeleton, Wordmark } from "./ui";

/**
 * Launch screen: the loaded screen's own frame (272 px sidebar, header, empty chat, composer)
 * drawn as placeholders, so nothing jumps when the session, documents and chat arrive.
 */
export function AppSkeleton({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div style={sx("min-height: 640px; height: 100dvh; color: #1D1C1A; font-size: 14px; background: #F4F2EE")} aria-busy={!error}>
      <div style={sx("height: 100%; display: flex")}>
        <aside className="side wide" aria-hidden style={sx("background: #F4F2EE; height: 100%")}>
          <div style={sx("width: 272px; height: 100%; display: flex; flex-direction: column")}>
            <div style={sx("height: 52px; flex: none; display: flex; align-items: center; padding: 0 10px 0 16px")}>
              <Wordmark size={24} />
            </div>
            <div style={sx("padding: 4px 18px; display: flex; flex-direction: column; gap: 18px; margin-top: 10px")}>
              {[64, 120, 104].map((w) => (
                <div key={w} style={sx("display: flex; align-items: center; gap: 10px")}>
                  <Skeleton style={sx("width: 16px; height: 16px; border-radius: 4px")} />
                  <Skeleton style={{ width: w, height: 11 }} />
                </div>
              ))}
            </div>
            <div style={sx("padding: 22px 18px 6px")}>
              <Skeleton style={sx("width: 44px; height: 9px")} />
            </div>
            <div style={sx("padding: 6px 18px; display: flex; flex-direction: column; gap: 16px")}>
              {[96, 52, 70, 60].map((w) => (
                <div key={w} style={sx("display: flex; align-items: center; gap: 10px")}>
                  <Skeleton style={sx("width: 8px; height: 8px; border-radius: 3px")} />
                  <Skeleton style={{ width: w, height: 11 }} />
                </div>
              ))}
            </div>
            <div style={sx("padding: 22px 18px 6px")}>
              <Skeleton style={sx("width: 36px; height: 9px")} />
            </div>
            <div style={sx("padding: 4px 18px; display: flex; flex-direction: column; gap: 14px")}>
              {[150, 120, 136].map((w) => (
                <div key={w} style={sx("display: flex; gap: 10px")}>
                  <Skeleton style={sx("width: 26px; height: 30px; border-radius: 4px; flex: none")} />
                  <div style={sx("flex: 1; display: flex; flex-direction: column; gap: 7px; padding-top: 3px")}>
                    <Skeleton style={{ width: w, height: 11 }} />
                    <Skeleton style={sx("width: 90px; height: 9px")} />
                  </div>
                </div>
              ))}
            </div>
            <div style={sx("margin-top: auto; padding: 4px 10px 10px")}>
              <div aria-hidden style={sx("height: 1px; background: #E7E4DE; margin: 0 8px 6px")} />
              <div style={sx("height: 40px; display: flex; align-items: center; gap: 9px; padding: 0 6px")}>
                <Skeleton style={sx("width: 26px; height: 26px; border-radius: 99px; flex: none")} />
                <Skeleton style={sx("width: 140px; height: 10px")} />
              </div>
            </div>
          </div>
        </aside>
        <main className="panel" style={sx("flex: 1; min-width: 0; display: flex; flex-direction: column; padding-top: var(--safe-top)")}>
          <div style={sx("height: 52px; flex: none; display: flex; align-items: center; padding: 0 22px")}>
            <Skeleton style={sx("width: 170px; height: 14px")} />
          </div>
          <div style={sx("flex: 1; overflow: hidden; padding: 0 20px")}>
            {error ? (
              <div className="rise" role="alert" style={sx("max-width: 420px; margin: 0 auto; padding-top: 22vh; text-align: center")}>
                <p style={sx("margin: 0; color: #4A4743; line-height: 1.6")}>{error}</p>
                {onRetry && (
                  <button
                    type="button"
                    className="btn tap"
                    onClick={onRetry}
                    style={sx("margin-top: 16px; height: 36px; border: 1px solid #E7E4DE; background: #fff; border-radius: 10px; padding: 0 14px; font-size: 13px; color: #1D1C1A")}
                  >
                    Try again
                  </button>
                )}
              </div>
            ) : (
              <div role="status" aria-label="Opening your documents" style={sx("max-width: 640px; margin: 0 auto; padding-top: 16vh; display: flex; flex-direction: column; align-items: center")}>
                <Skeleton style={sx("width: min(420px, 80%); height: 40px; border-radius: 10px")} />
                <Skeleton style={sx("margin-top: 16px; width: min(340px, 70%); height: 12px")} />
                <div className="steps" style={sx("margin-top: 28px; width: 100%; max-width: 520px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px")}>
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} style={sx("height: 92px; border-radius: 14px")} />
                  ))}
                </div>
              </div>
            )}
          </div>
          <div style={sx("flex: none; padding: 0 12px calc(14px + env(safe-area-inset-bottom))")}>
            <div style={sx("max-width: 680px; margin: 0 auto")}>
              <div style={sx("background: #fff; border: 1px solid #E7E4DE; border-radius: 22px; padding: 14px 10px 10px 18px")}>
                <Skeleton style={sx("width: 200px; height: 12px")} />
                <div style={sx("margin-top: 16px; display: flex; justify-content: space-between; align-items: center")}>
                  <div style={sx("display: flex; gap: 6px")}>
                    <Skeleton style={sx("width: 32px; height: 32px; border-radius: 99px")} />
                    <Skeleton style={sx("width: 170px; height: 32px; border-radius: 99px")} />
                  </div>
                  <Skeleton style={sx("width: 34px; height: 34px; border-radius: 99px")} />
                </div>
              </div>
              <div className="wide" style={sx("margin: 12px auto 0; width: 360px; max-width: 100%")}>
                <Skeleton style={sx("height: 9px")} />
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
