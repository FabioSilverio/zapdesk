// Telegram "Feed": the posts of every channel in one timeline, in the order they came out (newest at the bottom,
// like a chat). New posts stream in live; scrolling up loads older ones.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { UiMessage } from "@shared/types";
import {
  getState,
  msgWatchers,
  openChat,
  setState,
  toast,
  useStore,
  zap,
} from "../state";
import { dayLabel, timeOf } from "../format";
import { Avatar } from "./Avatar";
import { Message } from "./Message";
import { GalleryLightbox } from "./ChatMedia";
import { ReactionGrid } from "./Pickers";
import { cleanError } from "./SendPreview";
import { Down } from "./icons";

const PAGE = 60;
const MAX = 400;
const keyOf = (m: UiMessage) => m.chatId + "/" + m.id;
const isChannel = (chatId: string) => !!getState().chats[chatId]?.channel;

export const openFeed = () => {
  void openChat(null);
  setState({ feed: true });
};

export function FeedView() {
  const [posts, setPosts] = useState<UiMessage[] | null>(null);
  const [more, setMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [viewer, setViewer] = useState<string | null>(null);
  const [reactFor, setReactFor] = useState<{
    m: UiMessage;
    x: number;
    y: number;
  } | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const chats = useStore((s) => s.chats);
  // same scroller as a chat (column-reverse): scrollTop 0 is the bottom, so new posts and older pages keep your place
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    zap
      .feed()
      .then((p) => {
        if (!alive) return;
        setPosts(p);
        setMore(p.length >= PAGE);
      })
      .catch((e) => {
        if (alive) setPosts([]);
        toast(cleanError(e) || "Não deu pra abrir o feed");
      });
    return () => {
      alive = false;
    };
  }, []);

  // live: new posts, edits, reactions and deletions from any channel
  useEffect(() => {
    const fn = (chatId: string, msgs: UiMessage[], removed?: string[]) => {
      if (!isChannel(chatId)) return;
      setPosts((cur) => {
        if (!cur) return cur;
        let next = cur;
        if (removed?.length) {
          const gone = new Set(removed.map((id) => chatId + "/" + id));
          next = next.filter((m) => !gone.has(keyOf(m)));
        }
        if (msgs.length) {
          const byKey = new Map(next.map((m, i) => [keyOf(m), i]));
          const oldest = next[0]?.ts ?? 0;
          next = [...next];
          let added = false;
          for (const m of msgs) {
            if (m.kind === "system") continue;
            const i = byKey.get(keyOf(m));
            if (i !== undefined) next[i] = m;
            else if (m.ts >= oldest || next.length < PAGE) {
              next.push(m);
              added = true;
            }
          }
          if (added) next.sort((a, b) => a.ts - b.ts);
          if (next.length > MAX) next = next.slice(-MAX);
        }
        return next;
      });
    };
    msgWatchers.add(fn);
    return () => void msgWatchers.delete(fn);
  }, []);

  const loadOlder = useCallback(async () => {
    if (!posts?.length || !more || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await zap.feed(posts[0].ts);
      const have = new Set(posts.map(keyOf));
      const fresh = older.filter((m) => !have.has(keyOf(m)));
      if (fresh.length) setPosts((cur) => [...fresh, ...(cur ?? [])]);
      if (older.length < PAGE) setMore(false);
    } finally {
      setLoadingOlder(false);
    }
  }, [posts, more, loadingOlder]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollTop > -80;
    if (bottom !== atBottom) setAtBottom(bottom);
    if (el.scrollHeight - el.clientHeight + el.scrollTop < 400)
      void loadOlder();
  };

  const photos = useMemo(
    () =>
      (posts ?? []).filter(
        (m) => m.kind === "image" && m.hasMedia && !m.revoked,
      ),
    [posts],
  );
  const viewerIdx = viewer ? photos.findIndex((m) => keyOf(m) === viewer) : -1;
  const onOpenImage = useCallback((m: UiMessage) => setViewer(keyOf(m)), []);
  const onReactMore = useCallback(
    (m: UiMessage, x: number, y: number) => setReactFor({ m, x, y }),
    [],
  );
  const channels = useMemo(
    () => Object.values(chats).filter((c) => c.channel && !c.archived).length,
    [chats],
  );

  return (
    <section className="chat feed-view">
      <header className="chat-head drag">
        <div className="chat-title">
          <div className="chat-title-text">
            <span className="chat-title-name">Feed dos canais</span>
            <span className="chat-sub">
              {channels} {channels === 1 ? "canal" : "canais"} · em ordem de
              chegada
            </span>
          </div>
        </div>
      </header>
      <div className="messages">
        <div
          className="msg-scroller feed-list"
          ref={scroller}
          onScroll={onScroll}
        >
          <div className="msg-inner">
            {posts === null ? (
              <div className="feed-empty">Juntando os posts dos canais…</div>
            ) : !posts.length ? (
              <div className="feed-empty">
                Nenhum post de canal ainda. Quando você seguir canais no
                Telegram, eles aparecem aqui.
              </div>
            ) : (
              <>
                <div className="list-top">
                  {loadingOlder ? (
                    <span className="media-spin" />
                  ) : !more ? (
                    <span className="dim">início do feed</span>
                  ) : null}
                </div>
                {posts.map((m, i) => {
                  const c = chats[m.chatId];
                  const newDay =
                    !posts[i - 1] ||
                    dayLabel(posts[i - 1].ts) !== dayLabel(m.ts);
                  return (
                    <div key={keyOf(m)} className="feed-post">
                      {newDay && (
                        <div className="day-sep">
                          <span>{dayLabel(m.ts)}</span>
                        </div>
                      )}
                      <button
                        className="feed-src"
                        onClick={() => void openChat(m.chatId)}
                        title="Abrir o canal"
                      >
                        <Avatar
                          id={m.chatId}
                          name={c?.name ?? "Canal"}
                          size={22}
                        />
                        <b>{c?.name ?? "Canal"}</b>
                        <span>{timeOf(m.ts)}</span>
                      </button>
                      <Message
                        m={m}
                        isGroup={false}
                        fresh={false}
                        onOpenImage={onOpenImage}
                        onReactMore={onReactMore}
                        feed
                      />
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>
        <AnimatePresence>
          {!atBottom && (
            <motion.button
              className="to-bottom"
              initial={{ opacity: 0, scale: 0.8, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8, y: 8 }}
              onClick={() =>
                scroller.current?.scrollTo({ top: 0, behavior: "smooth" })
              }
              title="Ir para os mais novos"
            >
              <Down size={16} />
            </motion.button>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {viewerIdx >= 0 && (
          <GalleryLightbox
            list={photos}
            index={viewerIdx}
            onChange={(i) => setViewer(photos[i] ? keyOf(photos[i]) : null)}
            onClose={() => setViewer(null)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {reactFor && (
          <>
            <div
              className="click-catcher"
              onMouseDown={() => setReactFor(null)}
            />
            <ReactionGrid
              key="feed-react"
              chatId={reactFor.m.chatId}
              onPick={(e) => {
                zap
                  .react(reactFor.m.chatId, reactFor.m.id, e)
                  .catch((err) => toast(cleanError(err) || "Não reagiu"));
                setReactFor(null);
              }}
              onClose={() => setReactFor(null)}
              style={{
                position: "fixed",
                left: Math.min(reactFor.x, window.innerWidth - 300),
                top: Math.max(
                  8,
                  Math.min(reactFor.y - 120, window.innerHeight - 300),
                ),
                bottom: "auto",
                right: "auto",
              }}
            />
          </>
        )}
      </AnimatePresence>
    </section>
  );
}
