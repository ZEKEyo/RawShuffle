// RawShuffleYT.m — Order-Preserving Full-Playlist (2,500+) CSPRNG Random-Jump Tweak for YouTube iOS (v21.45.4 / YouMod)
// Uses YouTube's own YTWatchFlowController (updateNextVideoEndpoint + playNextVideo) for real native playback,
// resolves GPBMessage @dynamic setters safely, and indexes full 2,500+ playlists via Elements/watchEndpoint + WEB/IOS browse.
// Zero CydiaSubstrate dependency — links only Foundation, UIKit, CoreGraphics, QuartzCore, Security, MediaPlayer.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "../Shared/RawShuffleCore.h"
#import "../Shared/RawShuffleHUD.h"
#import "../Shared/RawShuffleSwizzle.h"

// Live weak references to YouTube controllers
static __weak id gQueueController = nil;
static __weak id gWatchController = nil;
static __weak id gWatchFlowController = nil;
static __weak id gCollectionVC = nil;

// Original IMPs for YTWatchFlowController so our jumps never recurse infinitely
typedef void (*RSFlowUpdateFn)(id, SEL, id, id, id);
typedef BOOL (*RSFlowBoolFn)(id, SEL);
typedef void (*RSFlowVoidFn)(id, SEL);
static RSFlowUpdateFn gOrigFlowUpdateEndpoints = NULL;
static RSFlowBoolFn gOrigFlowPlayNext = NULL;
static RSFlowBoolFn gOrigFlowPlayPrev = NULL;
static RSFlowVoidFn gOrigFlowPlayAutoplay = NULL;

// Authentic YTICommand templates captured from live YouTube state
static id gGoldenNextEndpoint = nil;      // Captured from YTWatchFlowController updateNextVideoEndpoint:
static id gLastNavEndpointTemplate = nil; // Captured from YTIPlaylistPanelVideoRenderer navigationEndpoint
static id gLastWatchTransition = nil;

// Read-only ordered playlist state
static NSString *gCurrentPlaylistID = nil;
static NSMutableArray<NSString *> *gFullVideoIDs = nil;
static NSMutableDictionary<NSString *, NSNumber *> *gPanelSlotByVid = nil;
static NSMutableDictionary<NSString *, id> *gPanelNavEndpointByVid = nil;
static NSMutableArray<NSString *> *gPanelVideoIDs = nil;
static NSInteger gCurrentVideoPos = -1;
static BOOL gIsFullIndexing = NO;
static NSString *gFullIndexedPlaylistID = nil;

// Captured live YouTube iOS OAuth / API credentials (in-memory only, strictly for youtubei browse)
static NSMutableDictionary<NSString *, NSString *> *gCapturedAuth = nil;
static NSObject *gStateLock = nil;
static dispatch_queue_t gIndexQueue = nil;

// Shuffle + manual-pick history stack (0-based indices into gFullVideoIDs)
static NSMutableArray<NSNumber *> *gHistoryStack = nil;
static NSInteger gHistoryPointer = -1;

// Guards & diagnostics
static BOOL gIsRawShuffleJumping = NO;
static CFAbsoluteTime gLastJumpTimestamp = 0;
static NSMutableArray<NSString *> *gDiagNotes = nil;
static BOOL gLoggedGoldenEndpointOnce = NO;

static void rs_yt_init_globals(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        gStateLock = [[NSObject alloc] init];
        gFullVideoIDs = [NSMutableArray array];
        gPanelSlotByVid = [NSMutableDictionary dictionary];
        gPanelNavEndpointByVid = [NSMutableDictionary dictionary];
        gPanelVideoIDs = [NSMutableArray array];
        gCapturedAuth = [NSMutableDictionary dictionary];
        gHistoryStack = [NSMutableArray array];
        gDiagNotes = [NSMutableArray array];
        gIndexQueue = dispatch_queue_create("com.rawshuffle.yt.indexer", DISPATCH_QUEUE_SERIAL);

        NSString *gsPath = [[NSBundle mainBundle] pathForResource:@"GoogleService-Info" ofType:@"plist"];
        if (gsPath.length > 0) {
            NSDictionary *gs = [NSDictionary dictionaryWithContentsOfFile:gsPath];
            NSString *k = gs[@"API_KEY"];
            if ([k isKindOfClass:[NSString class]] && k.length > 10) {
                gCapturedAuth[@"X-Goog-Api-Key"] = [k copy];
            }
        }
    });
}

static void rs_yt_note(NSString *note) {
    if (!note.length) return;
    rs_yt_init_globals();
    @synchronized(gDiagNotes) {
        if (gDiagNotes.count < 50 && ![gDiagNotes containsObject:note]) {
            [gDiagNotes addObject:note];
        }
    }
}

// ============================================================================
// GPBMessage-Safe Objective-C Helpers (Triggers +resolveInstanceMethod: first!)
// ============================================================================
static id _Nullable rs_safe_obj_getter(id _Nullable obj, NSString *selName) {
    if (!obj || !selName.length) return nil;
    SEL sel = NSSelectorFromString(selName);
    // CRITICAL: respondsToSelector: triggers GPBMessage +resolveInstanceMethod: for @dynamic protobuf properties!
    if (![obj respondsToSelector:sel]) return nil;
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 2) return nil;
    const char *enc = method_getTypeEncoding(m);
    if (!enc || enc[0] != '@') return nil;
    return ((id (*)(id, SEL))objc_msgSend)(obj, sel);
}

static BOOL rs_safe_bool_getter(id _Nullable obj, NSString *selName, BOOL defaultVal) {
    if (!obj || !selName.length) return defaultVal;
    SEL sel = NSSelectorFromString(selName);
    if (![obj respondsToSelector:sel]) return defaultVal;
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 2) return defaultVal;
    const char *enc = method_getTypeEncoding(m);
    if (!enc || (enc[0] != 'B' && enc[0] != 'c')) return defaultVal;
    return ((BOOL (*)(id, SEL))objc_msgSend)(obj, sel);
}

static NSInteger rs_safe_int_getter(id _Nullable obj, NSString *selName, NSInteger defaultVal) {
    if (!obj || !selName.length) return defaultVal;
    SEL sel = NSSelectorFromString(selName);
    if (![obj respondsToSelector:sel]) return defaultVal;
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 2) return defaultVal;
    const char *enc = method_getTypeEncoding(m);
    if (!enc) return defaultVal;
    if (enc[0] == 'I') return (NSInteger)((unsigned int (*)(id, SEL))objc_msgSend)(obj, sel);
    if (enc[0] == 'i') return (NSInteger)((int (*)(id, SEL))objc_msgSend)(obj, sel);
    if (enc[0] == 'Q') return (NSInteger)((unsigned long long (*)(id, SEL))objc_msgSend)(obj, sel);
    if (enc[0] == 'q') return (NSInteger)((long long (*)(id, SEL))objc_msgSend)(obj, sel);
    return defaultVal;
}

static BOOL rs_safe_obj_setter(id _Nullable obj, NSString *selName, NSString * _Nullable kvcKey, id _Nullable val) {
    if (!obj || !selName.length) return NO;
    SEL sel = NSSelectorFromString(selName);
    // CRITICAL: respondsToSelector: materializes GPBMessage @dynamic setters!
    if ([obj respondsToSelector:sel]) {
        Method m = class_getInstanceMethod(object_getClass(obj), sel);
        if (m && method_getNumberOfArguments(m) == 3) {
            char argType[16] = {0};
            method_getArgumentType(m, 2, argType, sizeof(argType));
            if (argType[0] == '@') {
                ((void (*)(id, SEL, id))objc_msgSend)(obj, sel, val);
                return YES;
            }
        }
    }
    if (kvcKey.length) {
        @try {
            [obj setValue:val forKey:kvcKey];
            return YES;
        } @catch (__unused NSException *ex) {}
    }
    return NO;
}

static BOOL rs_safe_int_setter(id _Nullable obj, NSString *selName, NSString * _Nullable kvcKey, NSUInteger val) {
    if (!obj || !selName.length) return NO;
    SEL sel = NSSelectorFromString(selName);
    if ([obj respondsToSelector:sel]) {
        Method m = class_getInstanceMethod(object_getClass(obj), sel);
        if (m && method_getNumberOfArguments(m) == 3) {
            char argType[16] = {0};
            method_getArgumentType(m, 2, argType, sizeof(argType));
            if (argType[0] == 'I') { ((void (*)(id, SEL, unsigned int))objc_msgSend)(obj, sel, (unsigned int)val); return YES; }
            if (argType[0] == 'i') { ((void (*)(id, SEL, int))objc_msgSend)(obj, sel, (int)val); return YES; }
            if (argType[0] == 'Q') { ((void (*)(id, SEL, unsigned long long))objc_msgSend)(obj, sel, (unsigned long long)val); return YES; }
            if (argType[0] == 'q') { ((void (*)(id, SEL, long long))objc_msgSend)(obj, sel, (long long)val); return YES; }
        }
    }
    if (kvcKey.length) {
        @try {
            [obj setValue:@(val) forKey:kvcKey];
            return YES;
        } @catch (__unused NSException *ex) {}
    }
    return NO;
}

static NSString * _Nullable rs_regex_group1(NSString *text, NSString *pattern) {
    if (!text.length) return nil;
    NSRegularExpression *rx = [NSRegularExpression regularExpressionWithPattern:pattern options:0 error:nil];
    NSTextCheckingResult *m = [rx firstMatchInString:text options:0 range:NSMakeRange(0, text.length)];
    if (m && m.numberOfRanges > 1) {
        NSRange r = [m rangeAtIndex:1];
        if (r.location != NSNotFound) return [text substringWithRange:r];
    }
    return nil;
}

static NSString *rs_normalize_pid(NSString * _Nullable pid) {
    if (!pid.length) return @"";
    if ([pid hasPrefix:@"VL"] && pid.length > 2) return [pid substringFromIndex:2];
    return pid;
}

static id _Nullable rs_yt_unwrap_video_renderer(id _Nullable entry) {
    if (!entry) return nil;
    if (rs_safe_obj_getter(entry, @"videoId") || rs_safe_obj_getter(entry, @"videoID")) return entry;
    if (rs_safe_bool_getter(entry, @"hasPlaylistPanelVideoRenderer", YES)) {
        id v = rs_safe_obj_getter(entry, @"playlistPanelVideoRenderer");
        if (v) return v;
    }
    if (rs_safe_bool_getter(entry, @"hasPlaylistPanelVideoWrapperRenderer", YES)) {
        id wrap = rs_safe_obj_getter(entry, @"playlistPanelVideoWrapperRenderer");
        if (wrap) {
            id primary = rs_safe_obj_getter(wrap, @"primaryRenderer");
            id v = rs_safe_obj_getter(primary, @"playlistPanelVideoRenderer");
            if (v) return v;
            return wrap;
        }
    }
    return rs_safe_obj_getter(entry, @"playlistPanelVideoRenderer");
}

static NSString *rs_yt_video_id_from_entry(id entry) {
    id v = rs_yt_unwrap_video_renderer(entry) ?: entry;
    id vid = rs_safe_obj_getter(v, @"videoID") ?: rs_safe_obj_getter(v, @"videoId");
    return vid ? [vid description] : @"";
}

static BOOL rs_yt_entry_is_selected(id entry) {
    id v = rs_yt_unwrap_video_renderer(entry);
    if (!v) return NO;
    return rs_safe_bool_getter(v, @"selected", NO) || rs_safe_bool_getter(v, @"isSelected", NO);
}

static NSString * _Nullable rs_yt_cmd_video_id(id _Nullable cmd) {
    if (!cmd) return nil;
    id we = rs_safe_obj_getter(cmd, @"watchEndpoint");
    if (!we) return nil;
    id vid = rs_safe_obj_getter(we, @"videoId") ?: rs_safe_obj_getter(we, @"videoID");
    NSString *s = vid ? [vid description] : nil;
    return (s.length == 11) ? s : nil;
}

static NSString * _Nullable rs_yt_cmd_playlist_id(id _Nullable cmd) {
    if (!cmd) return nil;
    id we = rs_safe_obj_getter(cmd, @"watchEndpoint");
    if (!we) return nil;
    id pid = rs_safe_obj_getter(we, @"playlistId") ?: rs_safe_obj_getter(we, @"playlistID");
    NSString *s = pid ? [pid description] : nil;
    return s.length ? s : nil;
}

static void rs_yt_refresh_hud_badge(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[RawShuffleHUD shared] refreshAppearance];
    });
}

// Forward declaration
static void rs_yt_start_full_playlist_index(NSString *playlistId);

// ============================================================================
// Capture Live Auth & API Key from Any YouTube Request
// ============================================================================
static void rs_yt_capture_from_url_and_headers(NSURL * _Nullable url, NSDictionary<NSString *, NSString *> * _Nullable headers) {
    BOOL gainedKeyOrBearer = NO;
    NSString *pendingPid = nil;

    @synchronized(gStateLock) {
        BOOL hadBoth = (gCapturedAuth[@"Authorization"].length > 0 && gCapturedAuth[@"X-Goog-Api-Key"].length > 0);

        if (url.query.length > 0) {
            NSString *host = url.host.lowercaseString ?: @"";
            if ([host containsString:@"googleapis.com"] || [host containsString:@"youtube.com"]) {
                NSString *k = rs_regex_group1(url.query, @"(?:^|&)key=(AIza[0-9A-Za-z_-]+)");
                if (k.length > 15 && !gCapturedAuth[@"X-Goog-Api-Key"]) {
                    gCapturedAuth[@"X-Goog-Api-Key"] = k;
                }
            }
        }

        if ([headers isKindOfClass:[NSDictionary class]]) {
            for (NSString *field in headers) {
                id rawVal = headers[field];
                if (![rawVal isKindOfClass:[NSString class]]) continue;
                NSString *val = (NSString *)rawVal;
                if (!val.length) continue;

                if ([field caseInsensitiveCompare:@"Authorization"] == NSOrderedSame && [val hasPrefix:@"Bearer "]) {
                    gCapturedAuth[@"Authorization"] = [val copy];
                } else if ([field caseInsensitiveCompare:@"X-Goog-Api-Key"] == NSOrderedSame && val.length > 15) {
                    gCapturedAuth[@"X-Goog-Api-Key"] = [val copy];
                } else if ([field caseInsensitiveCompare:@"X-Goog-Visitor-Id"] == NSOrderedSame) {
                    gCapturedAuth[@"X-Goog-Visitor-Id"] = [val copy];
                } else if ([field caseInsensitiveCompare:@"X-Goog-PageId"] == NSOrderedSame) {
                    gCapturedAuth[@"X-Goog-PageId"] = [val copy];
                }
            }
        }

        BOOL nowHasBoth = (gCapturedAuth[@"Authorization"].length > 0 && gCapturedAuth[@"X-Goog-Api-Key"].length > 0);
        if (!hadBoth && nowHasBoth && gCurrentPlaylistID.length > 0 && gFullVideoIDs.count <= 200 && !gIsFullIndexing) {
            gainedKeyOrBearer = YES;
            pendingPid = [gCurrentPlaylistID copy];
        }
    }

    if (gainedKeyOrBearer && pendingPid.length > 0) {
        rs_yt_start_full_playlist_index(pendingPid);
    }
}

// ============================================================================
// Full 2,500+ Playlist Background Indexer (Universal JSON + Elements + WEB Browse)
// ============================================================================
static BOOL rs_is_valid_yt_vid(id _Nullable obj) {
    if (![obj isKindOfClass:[NSString class]]) return NO;
    NSString *s = (NSString *)obj;
    if (s.length != 11) return NO;
    for (NSUInteger i = 0; i < 11; i++) {
        unichar c = [s characterAtIndex:i];
        BOOL ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
        if (!ok) return NO;
    }
    return YES;
}

static void rs_add_unique_vid(NSString *vid, NSMutableArray<NSString *> *vidsOut, NSMutableSet<NSString *> *seenVids) {
    if (!rs_is_valid_yt_vid(vid)) return;
    if (![seenVids containsObject:vid]) {
        [seenVids addObject:vid];
        [vidsOut addObject:vid];
    }
}

static void rs_extract_browse_items_and_tokens(id node,
                                               NSString *targetPidNorm,
                                               NSMutableArray<NSString *> *vidsOut,
                                               NSMutableSet<NSString *> *seenVids,
                                               NSMutableArray<NSString *> *tokensOut) {
    if (!node) return;
    if ([node isKindOfClass:[NSArray class]]) {
        for (id el in (NSArray *)node) {
            rs_extract_browse_items_and_tokens(el, targetPidNorm, vidsOut, seenVids, tokensOut);
        }
        return;
    }
    if (![node isKindOfClass:[NSDictionary class]]) return;
    NSDictionary *dict = (NSDictionary *)node;

    // 1. Always collect continuation tokens (never ignore siblings)
    NSDictionary *cc = dict[@"continuationCommand"];
    if ([cc isKindOfClass:[NSDictionary class]]) {
        NSString *tok = cc[@"token"];
        if ([tok isKindOfClass:[NSString class]] && tok.length > 0) [tokensOut addObject:tok];
    }
    NSDictionary *ncd = dict[@"nextContinuationData"];
    if ([ncd isKindOfClass:[NSDictionary class]]) {
        NSString *tok = ncd[@"continuation"];
        if ([tok isKindOfClass:[NSString class]] && tok.length > 0) [tokensOut addObject:tok];
    }

    // 2. Classic & modern video renderers
    for (NSString *rKey in @[@"playlistVideoRenderer", @"playlistPanelVideoRenderer", @"compactVideoRenderer", @"videoWithContextRenderer", @"gridVideoRenderer"]) {
        NSDictionary *r = dict[rKey];
        if ([r isKindOfClass:[NSDictionary class]]) {
            rs_add_unique_vid(r[@"videoId"], vidsOut, seenVids);
        }
    }

    NSDictionary *lv = dict[@"lockupViewModel"];
    if ([lv isKindOfClass:[NSDictionary class]]) {
        rs_add_unique_vid(lv[@"contentId"], vidsOut, seenVids);
    }

    // 3. Universal watchEndpoint matcher (works inside YouTube iOS v21 elementRenderer / newElement / onTap!)
    NSDictionary *we = dict[@"watchEndpoint"];
    if ([we isKindOfClass:[NSDictionary class]]) {
        NSString *vid = we[@"videoId"];
        NSString *epid = we[@"playlistId"];
        if (rs_is_valid_yt_vid(vid)) {
            if (!targetPidNorm.length || !epid.length || [rs_normalize_pid(epid) isEqualToString:targetPidNorm]) {
                rs_add_unique_vid(vid, vidsOut, seenVids);
            }
        }
    }

    // 4. Direct (videoId + matching playlistId) dict inside Elements models
    id directVid = dict[@"videoId"];
    id directPid = dict[@"playlistId"];
    if (rs_is_valid_yt_vid(directVid) && [directPid isKindOfClass:[NSString class]]) {
        if (!targetPidNorm.length || [rs_normalize_pid((NSString *)directPid) isEqualToString:targetPidNorm]) {
            rs_add_unique_vid((NSString *)directVid, vidsOut, seenVids);
        }
    }

    for (NSString *k in dict) {
        if ([k isEqualToString:@"header"] || [k isEqualToString:@"topbar"] ||
            [k isEqualToString:@"responseContext"] || [k isEqualToString:@"frameworkUpdates"] ||
            [k isEqualToString:@"microformat"] || [k isEqualToString:@"sidebar"] ||
            [k isEqualToString:@"trackingParams"] || [k isEqualToString:@"loggingDirectives"]) {
            continue;
        }
        rs_extract_browse_items_and_tokens(dict[k], targetPidNorm, vidsOut, seenVids, tokensOut);
    }
}

static NSString *rs_find_first_content_item_keys(id node, NSInteger depth) {
    if (!node || depth > 10) return @"";
    if ([node isKindOfClass:[NSArray class]]) {
        for (id el in (NSArray *)node) {
            NSString *r = rs_find_first_content_item_keys(el, depth + 1);
            if (r.length) return r;
        }
        return @"";
    }
    if (![node isKindOfClass:[NSDictionary class]]) return @"";
    NSDictionary *d = (NSDictionary *)node;
    NSArray *items = d[@"contents"] ?: d[@"continuationItems"];
    if ([items isKindOfClass:[NSArray class]] && items.count > 0) {
        id first = items.firstObject;
        if ([first isKindOfClass:[NSDictionary class]]) {
            NSArray *keys = [(NSDictionary *)first allKeys];
            if ([keys containsObject:@"elementRenderer"] || [keys containsObject:@"playlistVideoRenderer"] || [keys containsObject:@"itemSectionRenderer"]) {
                // Drill down into itemSectionRenderer if needed
                if ([keys containsObject:@"itemSectionRenderer"]) {
                    NSString *sub = rs_find_first_content_item_keys(first[@"itemSectionRenderer"], depth + 1);
                    if (sub.length) return sub;
                }
                return [keys componentsJoinedByString:@","];
            }
        }
    }
    for (NSString *k in d) {
        if ([k isEqualToString:@"header"] || [k isEqualToString:@"responseContext"] || [k isEqualToString:@"frameworkUpdates"]) continue;
        NSString *r = rs_find_first_content_item_keys(d[k], depth + 1);
        if (r.length) return r;
    }
    return @"";
}

static NSDictionary * _Nullable rs_sync_json_post(NSString *urlStr, NSDictionary<NSString *, NSString *> *headers, NSDictionary *bodyObj, NSInteger *outStatus) {
    NSURL *url = [NSURL URLWithString:urlStr];
    if (!url) return nil;
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.HTTPMethod = @"POST";
    req.timeoutInterval = 12.0;
    for (NSString *k in headers) {
        [req setValue:headers[k] forHTTPHeaderField:k];
    }
    req.HTTPBody = [NSJSONSerialization dataWithJSONObject:bodyObj options:0 error:nil];

    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    __block NSData *respData = nil;
    __block NSInteger statusCode = 0;
    NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        if ([response isKindOfClass:[NSHTTPURLResponse class]]) {
            statusCode = [(NSHTTPURLResponse *)response statusCode];
        }
        if (!error) respData = data;
        dispatch_semaphore_signal(sem);
    }];
    [task resume];
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(13 * NSEC_PER_SEC)));
    if (outStatus) *outStatus = statusCode;
    if (!respData.length || statusCode < 200 || statusCode >= 300) return nil;
    id parsed = [NSJSONSerialization JSONObjectWithData:respData options:0 error:nil];
    return [parsed isKindOfClass:[NSDictionary class]] ? (NSDictionary *)parsed : nil;
}

static NSString * _Nullable rs_sync_http_get_string(NSString *urlStr, NSString *userAgent) {
    NSURL *url = [NSURL URLWithString:urlStr];
    if (!url) return nil;
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url];
    req.timeoutInterval = 12.0;
    [req setValue:userAgent forHTTPHeaderField:@"User-Agent"];
    [req setValue:@"en-US,en;q=0.9" forHTTPHeaderField:@"Accept-Language"];
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    __block NSData *respData = nil;
    NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        if (!error) respData = data;
        dispatch_semaphore_signal(sem);
    }];
    [task resume];
    dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(13 * NSEC_PER_SEC)));
    if (!respData.length) return nil;
    return [[NSString alloc] initWithData:respData encoding:NSUTF8StringEncoding];
}

static NSArray<NSString *> *rs_run_browse_crawl(NSString *urlStr,
                                                NSDictionary<NSString *, NSString *> *hdrs,
                                                NSDictionary *ctx,
                                                NSString *browseId,
                                                NSString *targetPidNorm,
                                                NSString *pidCopy,
                                                NSString *label) {
    NSMutableArray<NSString *> *vids = [NSMutableArray array];
    NSMutableSet<NSString *> *seenVids = [NSMutableSet set];
    NSMutableArray<NSString *> *tokenQueue = [NSMutableArray array];
    NSMutableSet<NSString *> *seenTokens = [NSMutableSet set];

    NSInteger status = 0;
    NSDictionary *firstJson = rs_sync_json_post(urlStr, hdrs, @{ @"context": ctx, @"browseId": browseId }, &status);
    if (!firstJson) {
        rs_yt_note([NSString stringWithFormat:@"FullIndex(%@): HTTP %ld", label, (long)status]);
        return vids;
    }

    rs_extract_browse_items_and_tokens(firstJson, targetPidNorm, vids, seenVids, tokenQueue);
    if (vids.count == 0) {
        NSString *sampleKeys = rs_find_first_content_item_keys(firstJson, 0);
        rs_yt_note([NSString stringWithFormat:@"FullIndex(%@): 0 vids on page 1 (HTTP %ld, tokens=%lu, keys=%@)",
                    label, (long)status, (unsigned long)tokenQueue.count, sampleKeys.length ? sampleKeys : @"?"]);
        return vids; // Abort immediately instead of crawling 40 empty pages!
    }

    NSUInteger pages = 1;
    while (tokenQueue.count > 0 && pages < 150) {
        NSString *tok = tokenQueue.firstObject;
        [tokenQueue removeObjectAtIndex:0];
        if (!tok.length || [seenTokens containsObject:tok]) continue;
        [seenTokens addObject:tok];

        NSDictionary *pJson = rs_sync_json_post(urlStr, hdrs, @{ @"context": ctx, @"continuation": tok }, &status);
        if (!pJson) break;
        pages++;
        NSUInteger before = vids.count;
        rs_extract_browse_items_and_tokens(pJson, targetPidNorm, vids, seenVids, tokenQueue);
        if (vids.count == before && tokenQueue.count == 0) break;

        if (pages % 3 == 0 && vids.count > gFullVideoIDs.count) {
            @synchronized(gStateLock) {
                if ([gCurrentPlaylistID isEqualToString:pidCopy]) [gFullVideoIDs setArray:vids];
            }
            rs_yt_refresh_hud_badge();
        }
    }

    rs_yt_note([NSString stringWithFormat:@"FullIndex(%@): %lu vids across %lu pages (HTTP %ld)",
                label, (unsigned long)vids.count, (unsigned long)pages, (long)status]);
    return vids;
}

static void rs_yt_start_full_playlist_index(NSString *playlistId) {
    if (!playlistId.length) return;
    rs_yt_init_globals();

    @synchronized(gStateLock) {
        if (gIsFullIndexing) return;
        if ([gFullIndexedPlaylistID isEqualToString:playlistId] && gFullVideoIDs.count > 200) return;
        gIsFullIndexing = YES;
    }

    NSString *pidCopy = [playlistId copy];
    NSString *pidNorm = rs_normalize_pid(pidCopy);
    NSString *browseId = [pidCopy hasPrefix:@"VL"] ? pidCopy : [@"VL" stringByAppendingString:pidCopy];

    dispatch_async(gIndexQueue, ^{
        @autoreleasepool {
            NSDictionary<NSString *, NSString *> *authSnap = nil;
            @synchronized(gStateLock) { authSnap = [gCapturedAuth copy]; }

            NSString *bearer = authSnap[@"Authorization"];
            NSString *apiKey = authSnap[@"X-Goog-Api-Key"];
            NSString *visitor = authSnap[@"X-Goog-Visitor-Id"];
            NSString *pageId = authSnap[@"X-Goog-PageId"];
            NSString *appVer = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"21.45.4";

            NSArray<NSString *> *bestVids = @[];

            // Path A1: Authenticated IOS browse (supports Private playlists & Liked Videos LL!)
            if (bearer.length > 0 && apiKey.length > 0) {
                NSString *urlStr = [NSString stringWithFormat:@"https://youtubei.googleapis.com/youtubei/v1/browse?key=%@&prettyPrint=false", apiKey];
                NSMutableDictionary<NSString *, NSString *> *hdrs = [NSMutableDictionary dictionaryWithDictionary:@{
                    @"Content-Type": @"application/json",
                    @"Authorization": bearer,
                    @"X-Goog-Api-Key": apiKey,
                    @"X-YouTube-Client-Name": @"5",
                    @"X-YouTube-Client-Version": appVer
                }];
                if (visitor.length > 0) hdrs[@"X-Goog-Visitor-Id"] = visitor;
                if (pageId.length > 0) hdrs[@"X-Goog-PageId"] = pageId;

                NSMutableDictionary *clientDict = [NSMutableDictionary dictionaryWithDictionary:@{
                    @"clientName": @"IOS",
                    @"clientVersion": appVer,
                    @"hl": @"en",
                    @"gl": @"US"
                }];
                if (visitor.length > 0) clientDict[@"visitorData"] = visitor;

                bestVids = rs_run_browse_crawl(urlStr, hdrs, @{ @"client": clientDict }, browseId, pidNorm, pidCopy, @"IOS-Auth");

                // Path A2: Authenticated classic ANDROID/IOS fallback if v21 returned binary Elements with 0 JSON vids
                if (bestVids.count == 0) {
                    NSMutableDictionary<NSString *, NSString *> *hdrsClassic = [hdrs mutableCopy];
                    hdrsClassic[@"X-YouTube-Client-Name"] = @"3";
                    hdrsClassic[@"X-YouTube-Client-Version"] = @"19.29.37";
                    NSMutableDictionary *cliClassic = [NSMutableDictionary dictionaryWithDictionary:@{
                        @"clientName": @"ANDROID",
                        @"clientVersion": @"19.29.37",
                        @"androidSdkVersion": @(34),
                        @"hl": @"en",
                        @"gl": @"US"
                    }];
                    if (visitor.length > 0) cliClassic[@"visitorData"] = visitor;
                    bestVids = rs_run_browse_crawl(urlStr, hdrsClassic, @{ @"client": cliClassic }, browseId, pidNorm, pidCopy, @"ANDROID-Auth");
                }
            }

            // Path B: Direct WEB InnerTube /browse (works cleanly for Public & Unlisted playlists with full continuations!)
            if (bestVids.count <= 200) {
                NSString *webUA = @"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
                NSString *pageUrl = [NSString stringWithFormat:@"https://www.youtube.com/playlist?list=%@", pidNorm];
                NSString *html = rs_sync_http_get_string(pageUrl, webUA);
                NSString *webKey = rs_regex_group1(html ?: @"", @"\"INNERTUBE_API_KEY\":\"([^\"]+)\"") ?: apiKey;
                NSString *webVer = rs_regex_group1(html ?: @"", @"\"INNERTUBE_CLIENT_VERSION\":\"([^\"]+)\"") ?: @"2.20261201.00.00";
                NSString *webVis = rs_regex_group1(html ?: @"", @"\"VISITOR_DATA\":\"([^\"]+)\"") ?: visitor;

                if (webKey.length > 0) {
                    NSMutableDictionary<NSString *, NSString *> *hdrs = [NSMutableDictionary dictionaryWithDictionary:@{
                        @"Content-Type": @"application/json",
                        @"User-Agent": webUA,
                        @"X-YouTube-Client-Name": @"1",
                        @"X-YouTube-Client-Version": webVer,
                        @"Origin": @"https://www.youtube.com",
                        @"Referer": pageUrl
                    }];
                    if (webVis.length > 0) hdrs[@"X-Goog-Visitor-Id"] = webVis;

                    NSMutableDictionary *clientDict = [NSMutableDictionary dictionaryWithDictionary:@{
                        @"clientName": @"WEB",
                        @"clientVersion": webVer,
                        @"hl": @"en",
                        @"gl": @"US"
                    }];
                    if (webVis.length > 0) clientDict[@"visitorData"] = webVis;

                    NSString *bUrl = [NSString stringWithFormat:@"https://www.youtube.com/youtubei/v1/browse?key=%@&prettyPrint=false", webKey];
                    NSArray<NSString *> *webVids = rs_run_browse_crawl(bUrl, hdrs, @{ @"client": clientDict }, browseId, pidNorm, pidCopy, @"WEB-Browse");
                    if (webVids.count > bestVids.count) {
                        bestVids = webVids;
                    }
                }
            }

            @synchronized(gStateLock) {
                if ([gCurrentPlaylistID isEqualToString:pidCopy] && bestVids.count > gFullVideoIDs.count) {
                    NSString *curVid = (gCurrentVideoPos >= 0 && (NSUInteger)gCurrentVideoPos < gFullVideoIDs.count)
                        ? gFullVideoIDs[(NSUInteger)gCurrentVideoPos]
                        : nil;
                    [gFullVideoIDs setArray:bestVids];
                    if (curVid.length > 0) {
                        NSUInteger newIdx = [gFullVideoIDs indexOfObject:curVid];
                        if (newIdx != NSNotFound) gCurrentVideoPos = (NSInteger)newIdx;
                    }
                    gFullIndexedPlaylistID = pidCopy;
                }
                gIsFullIndexing = NO;
            }
            rs_yt_refresh_hud_badge();
        }
    });
}

// ============================================================================
// History & Panel State Management (Read-Only — Never Reorders Panel!)
// ============================================================================
static void rs_yt_record_history_pos(NSInteger videoPos) {
    rs_yt_init_globals();
    @synchronized(gStateLock) {
        if (videoPos < 0 || (NSUInteger)videoPos >= gFullVideoIDs.count) return;
        if (gHistoryPointer >= 0 && (NSUInteger)gHistoryPointer < gHistoryStack.count &&
            gHistoryStack[(NSUInteger)gHistoryPointer].integerValue == videoPos) {
            return;
        }
        if (gHistoryPointer >= 0 && (NSUInteger)gHistoryPointer + 1 < gHistoryStack.count) {
            [gHistoryStack removeObjectsInRange:NSMakeRange((NSUInteger)gHistoryPointer + 1,
                                                            gHistoryStack.count - (NSUInteger)gHistoryPointer - 1)];
        }
        [gHistoryStack addObject:@(videoPos)];
        if (gHistoryStack.count > 400) [gHistoryStack removeObjectAtIndex:0];
        gHistoryPointer = (NSInteger)gHistoryStack.count - 1;

        NSString *vid = gFullVideoIDs[(NSUInteger)videoPos];
        if (vid.length > 0) [[RawShuffleSettings shared] recordPlayForKey:vid];
    }
}

static void rs_yt_observe_playlist_panel(id _Nullable panelObj, NSString *sourceTag) {
    if (!panelObj) return;
    rs_yt_init_globals();

    id renderer = panelObj;
    NSArray<NSString *> *arrayProps = @[@"contentsArray", @"contents", @"itemsArray", @"items", @"queueItems"];
    id arrObj = nil;

    for (NSString *p in arrayProps) {
        id candidate = rs_safe_obj_getter(renderer, p);
        if ([candidate isKindOfClass:[NSArray class]]) { arrObj = candidate; break; }
    }
    if (!arrObj) {
        for (NSString *wrapProp in @[@"playlistPanelRenderer", @"panelRenderer", @"renderer", @"playlistPanel"]) {
            id inner = rs_safe_obj_getter(panelObj, wrapProp);
            if (!inner) continue;
            for (NSString *p in arrayProps) {
                id candidate = rs_safe_obj_getter(inner, p);
                if ([candidate isKindOfClass:[NSArray class]]) { renderer = inner; arrObj = candidate; break; }
            }
            if (arrObj) break;
        }
    }
    if (!arrObj) return;

    NSString *pid = [rs_safe_obj_getter(renderer, @"playlistId") description]
                 ?: [rs_safe_obj_getter(renderer, @"playlistID") description]
                 ?: @"";

    NSArray *entries = (NSArray *)arrObj;
    NSMutableArray<NSString *> *panelVids = [NSMutableArray arrayWithCapacity:entries.count];
    NSMutableDictionary<NSString *, NSNumber *> *slotMap = [NSMutableDictionary dictionaryWithCapacity:entries.count];
    NSMutableDictionary<NSString *, id> *cmdMap = [NSMutableDictionary dictionaryWithCapacity:entries.count];
    NSString *selectedVid = nil;

    for (NSUInteger i = 0; i < entries.count; i++) {
        id entry = entries[i];
        id v = rs_yt_unwrap_video_renderer(entry);
        if (!v) continue;
        NSString *vid = rs_yt_video_id_from_entry(entry);
        if (!vid.length) continue;

        [panelVids addObject:vid];
        slotMap[vid] = @(i);

        id navCmd = rs_safe_obj_getter(v, @"navigationEndpoint");
        if (navCmd && rs_yt_cmd_video_id(navCmd).length == 11) {
            cmdMap[vid] = navCmd;
            if (!gLastNavEndpointTemplate) gLastNavEndpointTemplate = navCmd;
        }
        if (!selectedVid && rs_yt_entry_is_selected(entry)) {
            selectedVid = vid;
        }
    }

    if (!selectedVid) {
        NSInteger curIdx = rs_safe_int_getter(renderer, @"currentIndex", -1);
        if (curIdx >= 0 && (NSUInteger)curIdx < entries.count) {
            selectedVid = rs_yt_video_id_from_entry(entries[(NSUInteger)curIdx]);
        }
    }
    if (panelVids.count == 0) return;

    BOOL shouldKickFullIndex = NO;
    @synchronized(gStateLock) {
        BOOL playlistChanged = (pid.length > 0 && gCurrentPlaylistID.length > 0 && ![pid isEqualToString:gCurrentPlaylistID]);
        if (playlistChanged) {
            [gFullVideoIDs removeAllObjects];
            [gHistoryStack removeAllObjects];
            gHistoryPointer = -1;
            gFullIndexedPlaylistID = nil;
        }
        if (pid.length > 0) gCurrentPlaylistID = [pid copy];

        [gPanelVideoIDs setArray:panelVids];
        [gPanelSlotByVid setDictionary:slotMap];
        [gPanelNavEndpointByVid setDictionary:cmdMap];

        if (gFullVideoIDs.count < panelVids.count) {
            [gFullVideoIDs setArray:panelVids];
        }

        if (selectedVid.length > 0) {
            NSUInteger pos = [gFullVideoIDs indexOfObject:selectedVid];
            if (pos != NSNotFound) gCurrentVideoPos = (NSInteger)pos;
        }

        if (pid.length > 0 && ![gFullIndexedPlaylistID isEqualToString:pid] && !gIsFullIndexing) {
            shouldKickFullIndex = YES;
        }
    }

    if (!gIsRawShuffleJumping && gCurrentVideoPos >= 0) {
        rs_yt_record_history_pos(gCurrentVideoPos);
    }

    rs_yt_note([NSString stringWithFormat:@"%@ => panel=%lu full=%lu pos=#%ld cmdMap=%lu",
                sourceTag, (unsigned long)panelVids.count, (unsigned long)gFullVideoIDs.count,
                (long)(gCurrentVideoPos + 1), (unsigned long)cmdMap.count]);
    rs_yt_refresh_hud_badge();

    if (shouldKickFullIndex) {
        rs_yt_start_full_playlist_index(pid);
    }
}

static NSInteger rs_yt_pick_random_video_pos(NSUInteger totalCount, NSInteger excludePos) {
    if (totalCount <= 1) return 0;
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    NSMutableArray<NSNumber *> *candidates = [NSMutableArray arrayWithCapacity:totalCount];
    for (NSUInteger i = 0; i < totalCount; i++) {
        if ((NSInteger)i == excludePos) continue;
        [candidates addObject:@(i)];
    }
    if (candidates.count == 0) return 0;

    if (settings.reduceRepeats && settings.sessionPlayCounts.count > 0 && gFullVideoIDs.count == totalCount) {
        double totalWeight = 0.0;
        NSUInteger n = candidates.count;
        double *weights = (double *)calloc(n, sizeof(double));
        if (weights) {
            for (NSUInteger i = 0; i < n; i++) {
                NSUInteger pos = candidates[i].unsignedIntegerValue;
                NSString *vid = gFullVideoIDs[pos];
                NSInteger plays = settings.sessionPlayCounts[vid].integerValue;
                double w = pow(0.25, (double)MAX(0, plays));
                weights[i] = w;
                totalWeight += w;
            }
            double threshold = rs_random_double() * totalWeight;
            NSUInteger chosen = n - 1;
            for (NSUInteger i = 0; i < n; i++) {
                threshold -= weights[i];
                if (threshold <= 0.0) { chosen = i; break; }
            }
            free(weights);
            return candidates[chosen].integerValue;
        }
    }

    NSUInteger pick = rs_random_uint(candidates.count);
    return candidates[pick].integerValue;
}

// ============================================================================
// Build Verified Authentic YTICommand for ANY Song (1..2,500+)
// ============================================================================
static id _Nullable rs_yt_build_verified_watch_command(NSString *videoId, NSString * _Nullable playlistId, NSUInteger targetPos) {
    if (!videoId.length) return nil;

    // 1. Prefer an authentic YTICommand straight from the panel if its watchEndpoint.videoId matches!
    id exact = nil;
    id tmpl = nil;
    @synchronized(gStateLock) {
        exact = gPanelNavEndpointByVid[videoId];
        tmpl = gGoldenNextEndpoint ?: gLastNavEndpointTemplate;
    }
    if (exact && [rs_yt_cmd_video_id(exact) isEqualToString:videoId]) {
        return exact;
    }

    if (!tmpl && gLastWatchTransition) {
        tmpl = rs_safe_obj_getter(gLastWatchTransition, @"navigationEndpoint");
    }

    // 2. Copy our golden YTICommand template (or instantiate fresh YTICommand + YTIWatchEndpoint)
    id cmdCopy = nil;
    if (tmpl && [tmpl conformsToProtocol:@protocol(NSCopying)]) {
        cmdCopy = [tmpl copy];
    } else {
        Class cmdCls = NSClassFromString(@"YTICommand");
        if (cmdCls) cmdCopy = [[cmdCls alloc] init];
    }
    if (!cmdCopy) return nil;

    id we = rs_safe_obj_getter(cmdCopy, @"watchEndpoint");
    if (we && [we conformsToProtocol:@protocol(NSCopying)]) {
        we = [we copy];
    } else if (!we) {
        Class weCls = NSClassFromString(@"YTIWatchEndpoint");
        if (weCls) we = [[weCls alloc] init];
    }
    if (!we) return nil;

    // Mutate YTIWatchEndpoint using GPBMessage-resolved setters (and verify read-back!)
    rs_safe_obj_setter(we, @"setVideoId:", @"videoId", videoId);
    if (playlistId.length > 0) {
        rs_safe_obj_setter(we, @"setPlaylistId:", @"playlistId", rs_normalize_pid(playlistId));
    }
    rs_safe_int_setter(we, @"setIndex:", @"index", targetPos);
    rs_safe_obj_setter(we, @"setParams:", @"params", nil);
    rs_safe_obj_setter(we, @"setWatchNextParams:", @"watchNextParams", nil);

    rs_safe_obj_setter(cmdCopy, @"setWatchEndpoint:", @"watchEndpoint", we);

    NSString *checkVid = rs_yt_cmd_video_id(cmdCopy);
    if (![checkVid isEqualToString:videoId]) {
        rs_yt_note([NSString stringWithFormat:@"WARN: cmd build mismatch want=%@ got=%@", videoId, checkVid ?: @"nil"]);
        return nil;
    }
    return cmdCopy;
}

// ============================================================================
// REAL Native Playback via YTWatchFlowController (YouTube's Own Next-Track Engine!)
// ============================================================================
static BOOL rs_yt_jump_to_video_pos(NSInteger targetPos, BOOL pushHistory) {
    rs_yt_init_globals();

    NSString *targetVid = nil;
    NSString *prevVid = nil;
    NSInteger prevPos = -1;
    NSString *pid = nil;
    NSUInteger total = 0;

    @synchronized(gStateLock) {
        total = gFullVideoIDs.count;
        if (total <= 1 || targetPos < 0 || (NSUInteger)targetPos >= total) return NO;
        targetVid = gFullVideoIDs[(NSUInteger)targetPos];
        pid = gCurrentPlaylistID;
        if (gHistoryPointer > 0 && (NSUInteger)(gHistoryPointer - 1) < gHistoryStack.count) {
            prevPos = gHistoryStack[(NSUInteger)(gHistoryPointer - 1)].integerValue;
            if (prevPos >= 0 && (NSUInteger)prevPos < gFullVideoIDs.count) {
                prevVid = gFullVideoIDs[(NSUInteger)prevPos];
            }
        }
    }

    if (!targetVid.length) return NO;

    CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
    if (now - gLastJumpTimestamp < 0.35) return YES;
    gLastJumpTimestamp = now;

    if (pushHistory) rs_yt_record_history_pos(targetPos);
    gCurrentVideoPos = targetPos;
    [RawShuffleSettings shared].shuffleCount++;

    dispatch_block_t executePlay = ^{
        gIsRawShuffleJumping = YES;
        BOOL played = NO;
        RawShuffleSettings *settings = [RawShuffleSettings shared];

        id targetCmd = rs_yt_build_verified_watch_command(targetVid, pid, (NSUInteger)targetPos);
        id prevCmd = (prevVid.length && prevPos >= 0)
            ? rs_yt_build_verified_watch_command(prevVid, pid, (NSUInteger)prevPos)
            : nil;

        NSString *cmdVid = rs_yt_cmd_video_id(targetCmd) ?: @"?";
        NSString *cmdPid = rs_yt_cmd_playlist_id(targetCmd) ?: @"?";

        // TIER 1 (PRIMARY): YouTube's OWN YTWatchFlowController (updateNextVideoEndpoint + playNextVideo)!
        if (targetCmd && gWatchFlowController && gOrigFlowUpdateEndpoints && gOrigFlowPlayNext) {
            SEL updSel = NSSelectorFromString(@"updateNextVideoEndpoint:prevVideoEndpoint:autoplayVideoEndpoint:");
            SEL nextSel = NSSelectorFromString(@"playNextVideo");

            gOrigFlowUpdateEndpoints(gWatchFlowController, updSel, targetCmd, prevCmd, targetCmd);
            BOOL ok = gOrigFlowPlayNext(gWatchFlowController, nextSel);

            [settings recordHookHit:(ok ? @"Play.Flow.playNextVideo.YES" : @"Play.Flow.playNextVideo.NO")];
            rs_yt_note([NSString stringWithFormat:@"FlowJump -> %@ (vid=%@, pid=%@, pos=#%ld)",
                        ok ? @"YES" : @"NO", cmdVid, cmdPid, (long)(targetPos + 1)]);
            played = ok;
        }

        // TIER 2 (Fallback): Direct YTWatchTransition(initWithNavEndpoint:) -> YTWatchController
        if (!played && targetCmd && gWatchController) {
            Class wtCls = NSClassFromString(@"YTWatchTransition");
            SEL initSel = NSSelectorFromString(@"initWithNavEndpoint:");
            if (wtCls && [wtCls instancesRespondToSelector:initSel]) {
                id tr = ((id (*)(id, SEL, id))objc_msgSend)([wtCls alloc], initSel, targetCmd);
                if (tr) {
                    SEL setSel = NSSelectorFromString(@"setWatchTransition:startPlayback:");
                    if ([gWatchController respondsToSelector:setSel]) {
                        ((void (*)(id, SEL, id, BOOL))objc_msgSend)(gWatchController, setSel, tr, YES);
                        [settings recordHookHit:@"Play.Fallback.setWatchTransition"];
                        played = YES;
                    }
                }
            }
        }

        gIsRawShuffleJumping = NO;
        [[RawShuffleHUD shared] refreshAppearance];
    };

    if ([NSThread isMainThread]) {
        executePlay();
    } else {
        dispatch_async(dispatch_get_main_queue(), executePlay);
    }
    return YES;
}

static BOOL rs_yt_jump_random_next(void) {
    rs_yt_init_globals();
    NSUInteger total = 0;
    @synchronized(gStateLock) {
        total = gFullVideoIDs.count;
        if (total <= 1) return NO;
        if (gHistoryPointer >= 0 && (NSUInteger)gHistoryPointer + 1 < gHistoryStack.count) {
            gHistoryPointer++;
            NSInteger forwardPos = gHistoryStack[(NSUInteger)gHistoryPointer].integerValue;
            return rs_yt_jump_to_video_pos(forwardPos, NO);
        }
    }
    NSInteger nextPos = rs_yt_pick_random_video_pos(total, gCurrentVideoPos);
    return rs_yt_jump_to_video_pos(nextPos, YES);
}

static BOOL rs_yt_jump_prev(void) {
    rs_yt_init_globals();
    NSInteger prevPos = -1;
    @synchronized(gStateLock) {
        if (gHistoryPointer > 0 && (NSUInteger)(gHistoryPointer - 1) < gHistoryStack.count) {
            gHistoryPointer--;
            prevPos = gHistoryStack[(NSUInteger)gHistoryPointer].integerValue;
        }
    }
    if (prevPos >= 0) return rs_yt_jump_to_video_pos(prevPos, NO);
    return NO;
}

// ============================================================================
// Install Runtime Hooks
// ============================================================================
static void rs_install_youtube_hooks(void) {
    rs_yt_init_globals();
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    // -------------------------------------------------------------------------
    // 0. Passive API Key & Bearer Capture
    // -------------------------------------------------------------------------
    Class mutReqCls = [NSMutableURLRequest class];

    SEL setValSel = @selector(setValue:forHTTPHeaderField:);
    Method mSetVal = class_getInstanceMethod(mutReqCls, setValSel);
    if (mSetVal) {
        IMP origImp = method_getImplementation(mSetVal);
        typedef void (*OrigFn)(id, SEL, NSString *, NSString *);
        OrigFn origFn = (OrigFn)origImp;
        method_setImplementation(mSetVal, imp_implementationWithBlock(^(id _self, NSString *val, NSString *field) {
            origFn(_self, setValSel, val, field);
            if (val.length && field.length) {
                rs_yt_capture_from_url_and_headers([(NSURLRequest *)_self URL], @{ field: val });
            }
        }));
        [settings logHook:@"Hooked -[NSMutableURLRequest setValue:forHTTPHeaderField:]"];
    }

    SEL setURLSel = @selector(setURL:);
    Method mSetURL = class_getInstanceMethod(mutReqCls, setURLSel);
    if (mSetURL) {
        IMP origImp = method_getImplementation(mSetURL);
        typedef void (*OrigFn)(id, SEL, NSURL *);
        OrigFn origFn = (OrigFn)origImp;
        method_setImplementation(mSetURL, imp_implementationWithBlock(^(id _self, NSURL *url) {
            origFn(_self, setURLSel, url);
            if (url) rs_yt_capture_from_url_and_headers(url, nil);
        }));
        [settings logHook:@"Hooked -[NSMutableURLRequest setURL:]"];
    }

    SEL setAllHdrSel = @selector(setAllHTTPHeaderFields:);
    Method mAllHdr = class_getInstanceMethod(mutReqCls, setAllHdrSel);
    if (mAllHdr) {
        IMP origImp = method_getImplementation(mAllHdr);
        typedef void (*OrigFn)(id, SEL, NSDictionary *);
        OrigFn origFn = (OrigFn)origImp;
        method_setImplementation(mAllHdr, imp_implementationWithBlock(^(id _self, NSDictionary *hdrs) {
            origFn(_self, setAllHdrSel, hdrs);
            if (hdrs.count) rs_yt_capture_from_url_and_headers([(NSURLRequest *)_self URL], hdrs);
        }));
        [settings logHook:@"Hooked -[NSMutableURLRequest setAllHTTPHeaderFields:]"];
    }

    Class sessionCls = [NSURLSession class];
    SEL dtReqSel = @selector(dataTaskWithRequest:);
    Method mDtReq = class_getInstanceMethod(sessionCls, dtReqSel);
    if (mDtReq) {
        IMP origImp = method_getImplementation(mDtReq);
        typedef id (*OrigFn)(id, SEL, NSURLRequest *);
        OrigFn origFn = (OrigFn)origImp;
        method_setImplementation(mDtReq, imp_implementationWithBlock(^id(id _self, NSURLRequest *req) {
            if ([req isKindOfClass:[NSURLRequest class]]) {
                rs_yt_capture_from_url_and_headers(req.URL, req.allHTTPHeaderFields);
            }
            return origFn(_self, dtReqSel, req);
        }));
        [settings logHook:@"Hooked -[NSURLSession dataTaskWithRequest:]"];
    }

    // -------------------------------------------------------------------------
    // 1. YTWatchFlowController (PRIMARY ENGINE — Next, Previous, Autoplay, CarPlay, Lock Screen!)
    // -------------------------------------------------------------------------
    Class flowCls = NSClassFromString(@"YTWatchFlowController");
    if (flowCls) {
        SEL updSel = NSSelectorFromString(@"updateNextVideoEndpoint:prevVideoEndpoint:autoplayVideoEndpoint:");
        Method mUpd = class_getInstanceMethod(flowCls, updSel);
        if (mUpd && method_getNumberOfArguments(mUpd) == 5) {
            gOrigFlowUpdateEndpoints = (RSFlowUpdateFn)method_getImplementation(mUpd);
            method_setImplementation(mUpd, imp_implementationWithBlock(^(id _self, id nextEp, id prevEp, id autoEp) {
                gWatchFlowController = _self;
                [settings recordHookHit:@"YTWatchFlowController.updateEndpoints"];
                if (nextEp && !gIsRawShuffleJumping) {
                    if (rs_yt_cmd_video_id(nextEp).length == 11) {
                        gGoldenNextEndpoint = nextEp;
                    }
                    if (!gLoggedGoldenEndpointOnce) {
                        gLoggedGoldenEndpointOnce = YES;
                        rs_yt_note([NSString stringWithFormat:@"GoldenNextEp => %@ (vid=%@, pid=%@)",
                                    NSStringFromClass(object_getClass(nextEp)),
                                    rs_yt_cmd_video_id(nextEp) ?: @"nil",
                                    rs_yt_cmd_playlist_id(nextEp) ?: @"nil"]);
                    }
                }
                gOrigFlowUpdateEndpoints(_self, updSel, nextEp, prevEp, autoEp);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController updateNextVideoEndpoint:prevVideoEndpoint:autoplayVideoEndpoint:]"];
        }

        SEL nextSel = NSSelectorFromString(@"playNextVideo");
        Method mNext = class_getInstanceMethod(flowCls, nextSel);
        if (mNext && method_getNumberOfArguments(mNext) == 2) {
            gOrigFlowPlayNext = (RSFlowBoolFn)method_getImplementation(mNext);
            method_setImplementation(mNext, imp_implementationWithBlock(^BOOL(id _self) {
                gWatchFlowController = _self;
                if (gIsRawShuffleJumping) return gOrigFlowPlayNext(_self, nextSel);
                [settings recordHookHit:@"YTWatchFlowController.playNextVideo"];
                if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_random_next()) {
                    return YES;
                }
                return gOrigFlowPlayNext(_self, nextSel);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController playNextVideo] (random jump)"];
        }

        SEL prevSel = NSSelectorFromString(@"playPreviousVideo");
        Method mPrev = class_getInstanceMethod(flowCls, prevSel);
        if (mPrev && method_getNumberOfArguments(mPrev) == 2) {
            gOrigFlowPlayPrev = (RSFlowBoolFn)method_getImplementation(mPrev);
            method_setImplementation(mPrev, imp_implementationWithBlock(^BOOL(id _self) {
                gWatchFlowController = _self;
                if (gIsRawShuffleJumping) return gOrigFlowPlayPrev(_self, prevSel);
                [settings recordHookHit:@"YTWatchFlowController.playPreviousVideo"];
                if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_prev()) {
                    return YES;
                }
                return gOrigFlowPlayPrev(_self, prevSel);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController playPreviousVideo] (history prev)"];
        }

        SEL autoSel = NSSelectorFromString(@"playAutoplay");
        Method mAuto = class_getInstanceMethod(flowCls, autoSel);
        if (mAuto && method_getNumberOfArguments(mAuto) == 2) {
            gOrigFlowPlayAutoplay = (RSFlowVoidFn)method_getImplementation(mAuto);
            method_setImplementation(mAuto, imp_implementationWithBlock(^(id _self) {
                gWatchFlowController = _self;
                if (gIsRawShuffleJumping) { gOrigFlowPlayAutoplay(_self, autoSel); return; }
                [settings recordHookHit:@"YTWatchFlowController.playAutoplay"];
                if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_random_next()) {
                    return;
                }
                gOrigFlowPlayAutoplay(_self, autoSel);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController playAutoplay] (end-of-video random jump)"];
        }

        SEL willTrSel = NSSelectorFromString(@"willMakeWatchTransition:fromNavigationEndpoint:");
        Method mWill = class_getInstanceMethod(flowCls, willTrSel);
        if (mWill && method_getNumberOfArguments(mWill) == 4) {
            IMP origImp = method_getImplementation(mWill);
            typedef void (*OrigFn)(id, SEL, id, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mWill, imp_implementationWithBlock(^(id _self, id tr, id ep) {
                gWatchFlowController = _self;
                if (tr) gLastWatchTransition = tr;
                [settings recordHookHit:@"YTWatchFlowController.willMakeWatchTransition"];
                origFn(_self, willTrSel, tr, ep);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController willMakeWatchTransition:fromNavigationEndpoint:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 2. YTWatchController: capture flowController + watchController on init
    // -------------------------------------------------------------------------
    Class watchCtrlCls = NSClassFromString(@"YTWatchController");
    if (watchCtrlCls) {
        SEL initWatchSel = NSSelectorFromString(@"initWithAccountID:watchTransition:flowController:delegate:parentResponder:");
        Method mInitW = class_getInstanceMethod(watchCtrlCls, initWatchSel);
        if (mInitW && method_getNumberOfArguments(mInitW) == 7) {
            IMP origImp = method_getImplementation(mInitW);
            typedef id (*OrigFn)(id, SEL, id, id, id, id, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mInitW, imp_implementationWithBlock(^id(id _self, id acc, id tr, id flow, id del, id resp) {
                id obj = origFn(_self, initWatchSel, acc, tr, flow, del, resp);
                if (obj) {
                    gWatchController = obj;
                    if (flow) gWatchFlowController = flow;
                    if (tr) gLastWatchTransition = tr;
                    [settings recordHookHit:@"YTWatchController.init"];
                }
                return obj;
            }));
            [settings logHook:@"Hooked -[YTWatchController initWithAccountID:...]"];
        }
    }

    // -------------------------------------------------------------------------
    // 3. YTQueueController & YTPlaylistPanelActionCoordinator (Read-Only Panel Index)
    // -------------------------------------------------------------------------
    Class queueCtrlCls = NSClassFromString(@"YTQueueController");
    if (queueCtrlCls) {
        SEL loadPanelSel = NSSelectorFromString(@"loadPlaylistPanel:");
        Method mLP = class_getInstanceMethod(queueCtrlCls, loadPanelSel);
        if (mLP && method_getNumberOfArguments(mLP) == 3) {
            IMP origImp = method_getImplementation(mLP);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mLP, imp_implementationWithBlock(^(id _self, id panel) {
                gQueueController = _self;
                [settings recordHookHit:@"YTQueueController.loadPlaylistPanel"];
                rs_yt_observe_playlist_panel(panel, @"loadPlaylistPanel");
                origFn(_self, loadPanelSel, panel);
            }));
            [settings logHook:@"Hooked -[YTQueueController loadPlaylistPanel:] (read-only + full 2500+ index)"];
        }
    }

    Class panelCoordCls = NSClassFromString(@"YTPlaylistPanelActionCoordinator");
    if (panelCoordCls) {
        SEL setPanelSel = NSSelectorFromString(@"setPlaylistPanelRenderer:");
        Method mSetP = class_getInstanceMethod(panelCoordCls, setPanelSel);
        if (mSetP && method_getNumberOfArguments(mSetP) == 3) {
            IMP origImp = method_getImplementation(mSetP);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mSetP, imp_implementationWithBlock(^(id _self, id renderer) {
                [settings recordHookHit:@"YTPlaylistPanelActionCoordinator.setPlaylistPanelRenderer"];
                rs_yt_observe_playlist_panel(renderer, @"coordinatorSetPanel");
                origFn(_self, setPanelSel, renderer);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelActionCoordinator setPlaylistPanelRenderer:]"];
        }

        SEL tapShufSel = NSSelectorFromString(@"didTapShuffleButtonFromView:");
        Method mTap = class_getInstanceMethod(panelCoordCls, tapShufSel);
        if (mTap && method_getNumberOfArguments(mTap) == 3) {
            IMP origImp = method_getImplementation(mTap);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mTap, imp_implementationWithBlock(^(id _self, id view) {
                [settings recordHookHit:@"YTPlaylistPanelActionCoordinator.didTapShuffleButton"];
                if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_random_next()) return;
                origFn(_self, tapShufSel, view);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelActionCoordinator didTapShuffleButtonFromView:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 4. YTQueueShuffleController: block server-side scrambling
    // -------------------------------------------------------------------------
    Class shuffleCtrlCls = NSClassFromString(@"YTQueueShuffleController");
    if (shuffleCtrlCls) {
        SEL srvSel = NSSelectorFromString(@"shouldServerShuffle");
        Method mSrv = class_getInstanceMethod(shuffleCtrlCls, srvSel);
        if (mSrv && method_getNumberOfArguments(mSrv) == 2) {
            const char *enc = method_getTypeEncoding(mSrv);
            if (enc && (enc[0] == 'B' || enc[0] == 'c')) {
                IMP origImp = method_getImplementation(mSrv);
                typedef BOOL (*OrigFn)(id, SEL);
                OrigFn origFn = (OrigFn)origImp;
                method_setImplementation(mSrv, imp_implementationWithBlock(^BOOL(id _self) {
                    if (settings.enabled) return NO;
                    return origFn(_self, srvSel);
                }));
                [settings logHook:@"Hooked -[YTQueueShuffleController shouldServerShuffle]"];
            }
        }
    }

    // -------------------------------------------------------------------------
    // 5. Track Now Playing transitions for Reduce Session Repeats
    // -------------------------------------------------------------------------
    Class npClass = [MPNowPlayingInfoCenter class];
    SEL setInfoSel = @selector(setNowPlayingInfo:);
    Method m = class_getInstanceMethod(npClass, setInfoSel);
    if (m) {
        IMP origImp = method_getImplementation(m);
        typedef void (*OrigSetInfo)(id, SEL, NSDictionary *);
        OrigSetInfo origFn = (OrigSetInfo)origImp;
        __block NSString *lastTitle = @"";
        method_setImplementation(m, imp_implementationWithBlock(^(id _self, NSDictionary *info) {
            if ([info isKindOfClass:[NSDictionary class]]) {
                NSString *title = info[MPMediaItemPropertyTitle] ?: @"";
                if (title.length > 0 && ![title isEqualToString:lastTitle]) {
                    lastTitle = title;
                    [settings recordPlayForKey:title];
                }
            }
            origFn(_self, setInfoSel, info);
        }));
        [settings logHook:@"Hooked -[MPNowPlayingInfoCenter setNowPlayingInfo:]"];
    }
}

static NSString *rs_build_youtube_diagnostics(void) {
    RawShuffleSettings *s = [RawShuffleSettings shared];
    NSString *ver = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"?";
    NSString *bid = NSBundle.mainBundle.bundleIdentifier ?: @"?";

    BOOL hasBearer = NO, hasKey = NO;
    @synchronized(gStateLock) {
        hasBearer = (gCapturedAuth[@"Authorization"].length > 0);
        hasKey = (gCapturedAuth[@"X-Goog-Api-Key"].length > 0);
    }

    NSMutableString *out = [NSMutableString string];
    [out appendFormat:@"=== RawShuffleYT v1.2.11 (WatchFlowController Random Jump) Diagnostics ===\n"];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | Random Jumps: %lu\n",
     s.enabled ? @"YES" : @"NO", s.reduceRepeats ? @"YES" : @"NO", (unsigned long)s.shuffleCount];
    [out appendFormat:@"Full Playlist: %lu | Panel Window: %lu | Pos: #%ld | History: %lu\n",
     (unsigned long)gFullVideoIDs.count,
     (unsigned long)gPanelVideoIDs.count,
     (long)(gCurrentVideoPos + 1),
     (unsigned long)gHistoryStack.count];
    [out appendFormat:@"Controllers: Flow=%@ WatchCtrl=%@ GoldenEp=%@ | Auth: Bearer=%@ Key=%@\n\n",
     gWatchFlowController ? @"OK" : @"nil",
     gWatchController ? @"OK" : @"nil",
     gGoldenNextEndpoint ? @"OK" : @"nil",
     hasBearer ? @"YES" : @"NO",
     hasKey ? @"YES" : @"NO"];

    [out appendString:@"--- Active Hooks ---\n"];
    for (NSString *h in s.hookLog) {
        [out appendFormat:@"• %@\n", h];
    }

    [out appendString:@"\n--- Live Hook Hit Counts ---\n"];
    @synchronized(s.hookHitCounts) {
        for (NSString *k in [s.hookHitCounts.allKeys sortedArrayUsingSelector:@selector(compare:)]) {
            [out appendFormat:@"• %@: %@\n", k, s.hookHitCounts[k]];
        }
    }

    if (gDiagNotes.count > 0) {
        [out appendString:@"\n--- Index & Playback Log ---\n"];
        @synchronized(gDiagNotes) {
            for (NSString *n in gDiagNotes) {
                [out appendFormat:@"• %@\n", n];
            }
        }
    }

    return out;
}

__attribute__((constructor))
static void RawShuffleYTInit(void) {
    @autoreleasepool {
        rs_yt_init_globals();
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            rs_install_youtube_hooks();
            RawShuffleHUD *hud = [RawShuffleHUD shared];
            hud.statusLineBuilder = ^NSString *{
                NSUInteger total = gFullVideoIDs.count;
                if (total > 0 && gCurrentVideoPos >= 0) {
                    return [NSString stringWithFormat:@"#%ld/%lu%@",
                            (long)(gCurrentVideoPos + 1),
                            (unsigned long)total,
                            gIsFullIndexing ? @"…" : @""];
                }
                if (total > 0) {
                    return [NSString stringWithFormat:@"%lu vids", (unsigned long)total];
                }
                return @"";
            };
            hud.onJumpNext = ^BOOL{
                return rs_yt_jump_random_next();
            };
            hud.onJumpPrev = ^BOOL{
                return rs_yt_jump_prev();
            };
            [hud installWithAppTag:@"YouTube" diagnosticsBuilder:^NSString *{
                return rs_build_youtube_diagnostics();
            }];
        });
    }
}
