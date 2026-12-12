// RawShuffleYT.m — Order-Preserving Full-Playlist (2,500+) CSPRNG Random-Jump Tweak for YouTube iOS (v21.45.4 / YouMod)
// Keeps your playlist in exact 1..N order, indexes beyond YouTube's 200-video panel cap, and triggers real native playback
// directly via YTWatchController + YTWatchTransition (with YTWatchLayerViewController / Responder fallback).
// Zero CydiaSubstrate dependency — links only Foundation, UIKit, CoreGraphics, QuartzCore, Security, MediaPlayer.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "../Shared/RawShuffleCore.h"
#import "../Shared/RawShuffleHUD.h"
#import "../Shared/RawShuffleSwizzle.h"

// Live weak references to YouTube controllers & templates
static __weak id gQueueController = nil;
static __weak id gWatchController = nil;
static __weak id gWatchFlowController = nil;
static __weak id gWatchDelegate = nil;
static __weak id gCollectionVC = nil;
static id gLastWatchTransition = nil;
static id gLastNavEndpointTemplate = nil;

// Read-only ordered playlist state
static NSString *gCurrentPlaylistID = nil;
static NSMutableArray<NSString *> *gFullVideoIDs = nil;                     // Full 1..N ordered video IDs (can exceed 200!)
static NSMutableDictionary<NSString *, NSNumber *> *gPanelSlotByVid = nil;  // videoId -> UI slot in current 200-item panel
static NSMutableDictionary<NSString *, id> *gPanelNavEndpointByVid = nil;   // videoId -> real YTICommand from panel entry
static NSMutableArray<NSString *> *gPanelVideoIDs = nil;                    // Ordered videoIDs in current panel
static NSInteger gCurrentVideoPos = -1;                                     // 0-based index in gFullVideoIDs
static BOOL gIsFullIndexing = NO;
static NSString *gFullIndexedPlaylistID = nil;

// Captured live YouTube iOS OAuth / API credentials (in-memory only, strictly for youtubei.googleapis.com/v1/browse)
static NSMutableDictionary<NSString *, NSString *> *gCapturedAuth = nil;
static NSObject *gStateLock = nil;
static dispatch_queue_t gIndexQueue = nil;

// Shuffle + manual-pick history stack (stores 0-based indices into gFullVideoIDs)
static NSMutableArray<NSNumber *> *gHistoryStack = nil;
static NSInteger gHistoryPointer = -1;

// Guards & diagnostics
static BOOL gIsRawShuffleJumping = NO;
static BOOL gSetTransitionFiredDuringJump = NO;
static CFAbsoluteTime gLastJumpTimestamp = 0;
static NSMutableArray<NSString *> *gDiagNotes = nil;
static BOOL gInspectedNavCmdOnce = NO;
static BOOL gInspectedWatchDelegateOnce = NO;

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

        // Pre-seed iOS API key from bundle plists if present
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
        if (gDiagNotes.count < 45 && ![gDiagNotes containsObject:note]) {
            [gDiagNotes addObject:note];
        }
    }
}

// ============================================================================
// Safe ABI-Checked Objective-C Helpers
// ============================================================================
static id _Nullable rs_safe_obj_getter(id _Nullable obj, NSString *selName) {
    if (!obj || !selName.length) return nil;
    SEL sel = NSSelectorFromString(selName);
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 2) return nil;
    const char *enc = method_getTypeEncoding(m);
    if (!enc || enc[0] != '@') return nil;
    return ((id (*)(id, SEL))objc_msgSend)(obj, sel);
}

static BOOL rs_safe_bool_getter(id _Nullable obj, NSString *selName, BOOL defaultVal) {
    if (!obj || !selName.length) return defaultVal;
    SEL sel = NSSelectorFromString(selName);
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 2) return defaultVal;
    const char *enc = method_getTypeEncoding(m);
    if (!enc || (enc[0] != 'B' && enc[0] != 'c')) return defaultVal;
    return ((BOOL (*)(id, SEL))objc_msgSend)(obj, sel);
}

static NSInteger rs_safe_int_getter(id _Nullable obj, NSString *selName, NSInteger defaultVal) {
    if (!obj || !selName.length) return defaultVal;
    SEL sel = NSSelectorFromString(selName);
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

static BOOL rs_safe_obj_setter(id _Nullable obj, NSString *selName, id _Nullable val) {
    if (!obj || !selName.length) return NO;
    SEL sel = NSSelectorFromString(selName);
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 3) return NO;
    char argType[16] = {0};
    method_getArgumentType(m, 2, argType, sizeof(argType));
    if (argType[0] != '@') return NO;
    ((void (*)(id, SEL, id))objc_msgSend)(obj, sel, val);
    return YES;
}

static BOOL rs_safe_int_setter(id _Nullable obj, NSString *selName, NSUInteger val) {
    if (!obj || !selName.length) return NO;
    SEL sel = NSSelectorFromString(selName);
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 3) return NO;
    char argType[16] = {0};
    method_getArgumentType(m, 2, argType, sizeof(argType));
    if (argType[0] == 'I') { ((void (*)(id, SEL, unsigned int))objc_msgSend)(obj, sel, (unsigned int)val); return YES; }
    if (argType[0] == 'i') { ((void (*)(id, SEL, int))objc_msgSend)(obj, sel, (int)val); return YES; }
    if (argType[0] == 'Q') { ((void (*)(id, SEL, unsigned long long))objc_msgSend)(obj, sel, (unsigned long long)val); return YES; }
    if (argType[0] == 'q') { ((void (*)(id, SEL, long long))objc_msgSend)(obj, sel, (long long)val); return YES; }
    return NO;
}

static void rs_inspect_class_methods(Class _Nullable cls, NSString *tag, NSArray<NSString *> *keywords) {
    if (!cls) return;
    unsigned int mCount = 0;
    Method *methods = class_copyMethodList(cls, &mCount);
    NSMutableArray<NSString *> *list = [NSMutableArray array];
    for (unsigned int i = 0; i < mCount && list.count < 16; i++) {
        const char *sn = sel_getName(method_getName(methods[i]));
        if (!sn) continue;
        NSString *s = [NSString stringWithUTF8String:sn];
        for (NSString *kw in keywords) {
            if ([s rangeOfString:kw options:NSCaseInsensitiveSearch].location != NSNotFound) {
                const char *enc = method_getTypeEncoding(methods[i]) ?: "?";
                [list addObject:[NSString stringWithFormat:@"%@[%s]", s, enc]];
                break;
            }
        }
    }
    if (methods) free(methods);
    rs_yt_note([NSString stringWithFormat:@"%@ => %@ (%@)", tag, NSStringFromClass(cls), [list componentsJoinedByString:@", "]]);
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
// Full 2,500+ Playlist Background Indexer (Authenticated IOS + Fixed WEB-Public)
// ============================================================================
static void rs_extract_browse_items_and_tokens(id node, NSMutableArray<NSString *> *vidsOut, NSMutableArray<NSString *> *tokensOut) {
    if (!node) return;
    if ([node isKindOfClass:[NSArray class]]) {
        for (id el in (NSArray *)node) rs_extract_browse_items_and_tokens(el, vidsOut, tokensOut);
        return;
    }
    if (![node isKindOfClass:[NSDictionary class]]) return;
    NSDictionary *dict = (NSDictionary *)node;

    // 1. Classic playlistVideoRenderer / playlistPanelVideoRenderer
    NSDictionary *pvr = dict[@"playlistVideoRenderer"] ?: dict[@"playlistPanelVideoRenderer"];
    if ([pvr isKindOfClass:[NSDictionary class]]) {
        NSString *vid = pvr[@"videoId"];
        if ([vid isKindOfClass:[NSString class]] && vid.length == 11) [vidsOut addObject:vid];
        return;
    }

    // 2. Modern lockupViewModel
    NSDictionary *lv = dict[@"lockupViewModel"];
    if ([lv isKindOfClass:[NSDictionary class]]) {
        NSString *cid = lv[@"contentId"];
        if ([cid isKindOfClass:[NSString class]] && cid.length == 11) [vidsOut addObject:cid];
        return;
    }

    // 3. Continuation token (ignore reloadContinuationData)
    NSDictionary *cc = dict[@"continuationCommand"];
    if ([cc isKindOfClass:[NSDictionary class]]) {
        NSString *tok = cc[@"token"];
        if ([tok isKindOfClass:[NSString class]] && tok.length > 0) [tokensOut addObject:tok];
        return;
    }
    NSDictionary *ncd = dict[@"nextContinuationData"];
    if ([ncd isKindOfClass:[NSDictionary class]]) {
        NSString *tok = ncd[@"continuation"];
        if ([tok isKindOfClass:[NSString class]] && tok.length > 0) [tokensOut addObject:tok];
        return;
    }

    for (NSString *k in dict) {
        if ([k isEqualToString:@"header"] || [k isEqualToString:@"topbar"] ||
            [k isEqualToString:@"responseContext"] || [k isEqualToString:@"frameworkUpdates"] ||
            [k isEqualToString:@"microformat"] || [k isEqualToString:@"sidebar"]) {
            continue;
        }
        rs_extract_browse_items_and_tokens(dict[k], vidsOut, tokensOut);
    }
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

static NSDictionary * _Nullable rs_extract_json_after_marker_objc(NSString *html, NSString *marker) {
    NSRange mr = [html rangeOfString:marker];
    if (mr.location == NSNotFound) return nil;
    NSRange brace = [html rangeOfString:@"{" options:0 range:NSMakeRange(mr.location + mr.length, html.length - (mr.location + mr.length))];
    if (brace.location == NSNotFound) return nil;
    NSUInteger start = brace.location;
    NSInteger depth = 0;
    BOOL inStr = NO;
    BOOL esc = NO;
    NSUInteger len = html.length;
    for (NSUInteger i = start; i < len; i++) {
        unichar ch = [html characterAtIndex:i];
        if (inStr) {
            if (esc) { esc = NO; }
            else if (ch == '\\') { esc = YES; }
            else if (ch == '"') { inStr = NO; }
        } else {
            if (ch == '"') inStr = YES;
            else if (ch == '{') depth++;
            else if (ch == '}') {
                depth--;
                if (depth == 0) {
                    NSString *slice = [html substringWithRange:NSMakeRange(start, i - start + 1)];
                    id obj = [NSJSONSerialization JSONObjectWithData:[slice dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
                    return [obj isKindOfClass:[NSDictionary class]] ? (NSDictionary *)obj : nil;
                }
            }
        }
    }
    return nil;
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
    dispatch_async(gIndexQueue, ^{
        @autoreleasepool {
            NSMutableArray<NSString *> *allVids = [NSMutableArray array];
            NSMutableArray<NSString *> *tokenQueue = [NSMutableArray array];
            NSMutableSet<NSString *> *seenTokens = [NSMutableSet set];

            NSDictionary<NSString *, NSString *> *authSnap = nil;
            @synchronized(gStateLock) {
                authSnap = [gCapturedAuth copy];
            }

            NSString *bearer = authSnap[@"Authorization"];
            NSString *apiKey = authSnap[@"X-Goog-Api-Key"];
            NSString *visitor = authSnap[@"X-Goog-Visitor-Id"];
            NSString *pageId = authSnap[@"X-Goog-PageId"];
            NSString *appVer = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"21.45.4";
            NSString *browseId = [pidCopy hasPrefix:@"VL"] ? pidCopy : [@"VL" stringByAppendingString:pidCopy];
            BOOL usedAuthenticatedIOS = NO;

            // Path A: Authenticated InnerTube IOS browse (supports Private playlists & Liked Videos LL!)
            if (bearer.length > 0 && apiKey.length > 0) {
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

                NSDictionary *ctx = @{ @"client": clientDict };
                NSString *urlStr = [NSString stringWithFormat:@"https://youtubei.googleapis.com/youtubei/v1/browse?key=%@&prettyPrint=false", apiKey];
                NSInteger status = 0;
                NSDictionary *firstJson = rs_sync_json_post(urlStr, hdrs, @{ @"context": ctx, @"browseId": browseId }, &status);
                if (firstJson) {
                    rs_extract_browse_items_and_tokens(firstJson, allVids, tokenQueue);
                    usedAuthenticatedIOS = (allVids.count > 0);
                    NSUInteger pages = 0;
                    while (tokenQueue.count > 0 && pages < 150) {
                        NSString *tok = tokenQueue.firstObject;
                        [tokenQueue removeObjectAtIndex:0];
                        if (!tok.length || [seenTokens containsObject:tok]) continue;
                        [seenTokens addObject:tok];
                        pages++;
                        NSDictionary *pJson = rs_sync_json_post(urlStr, hdrs, @{ @"context": ctx, @"continuation": tok }, &status);
                        if (!pJson) break;
                        rs_extract_browse_items_and_tokens(pJson, allVids, tokenQueue);
                        if (pages % 3 == 0 && allVids.count > gFullVideoIDs.count) {
                            @synchronized(gStateLock) {
                                if ([gCurrentPlaylistID isEqualToString:pidCopy]) [gFullVideoIDs setArray:allVids];
                            }
                            rs_yt_refresh_hud_badge();
                        }
                    }
                    rs_yt_note([NSString stringWithFormat:@"FullIndex(IOS-Auth): %lu vids across %lu pages (HTTP %ld)",
                                (unsigned long)allVids.count, (unsigned long)(pages + 1), (long)status]);
                } else {
                    rs_yt_note([NSString stringWithFormat:@"FullIndex(IOS-Auth) HTTP %ld", (long)status]);
                }
            }

            // Path B: Public/Unlisted WEB fallback (matching desktop Safari User-Agent + context.client.visitorData!)
            if (!usedAuthenticatedIOS || allVids.count <= 200) {
                NSMutableArray<NSString *> *webVids = [NSMutableArray array];
                NSMutableArray<NSString *> *webTokens = [NSMutableArray array];
                NSMutableSet<NSString *> *webSeen = [NSMutableSet set];

                NSString *webUA = @"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
                NSString *pageUrl = [NSString stringWithFormat:@"https://www.youtube.com/playlist?list=%@", pidCopy];
                NSString *html = rs_sync_http_get_string(pageUrl, webUA);
                if (html.length > 0) {
                    NSString *webKey = rs_regex_group1(html, @"\"INNERTUBE_API_KEY\":\"([^\"]+)\"");
                    NSString *webVer = rs_regex_group1(html, @"\"INNERTUBE_CLIENT_VERSION\":\"([^\"]+)\"") ?: @"2.20261201.00.00";
                    NSString *webVis = rs_regex_group1(html, @"\"VISITOR_DATA\":\"([^\"]+)\"");
                    NSDictionary *initData = rs_extract_json_after_marker_objc(html, @"var ytInitialData =")
                                          ?: rs_extract_json_after_marker_objc(html, @"window[\"ytInitialData\"] =");
                    if (initData) {
                        rs_extract_browse_items_and_tokens(initData, webVids, webTokens);
                    }
                    NSUInteger initTokCount = webTokens.count;
                    NSUInteger pages = 0;
                    NSInteger lastSt = 0;

                    if (webKey.length > 0 && webTokens.count > 0) {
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
                        NSDictionary *ctx = @{ @"client": clientDict };

                        NSString *bUrl = [NSString stringWithFormat:@"https://www.youtube.com/youtubei/v1/browse?key=%@&prettyPrint=false", webKey];
                        while (webTokens.count > 0 && pages < 150) {
                            NSString *tok = webTokens.firstObject;
                            [webTokens removeObjectAtIndex:0];
                            if (!tok.length || [webSeen containsObject:tok]) continue;
                            [webSeen addObject:tok];
                            pages++;
                            NSDictionary *pJson = rs_sync_json_post(bUrl, hdrs, @{ @"context": ctx, @"continuation": tok }, &lastSt);
                            if (!pJson) break;
                            NSUInteger before = webVids.count;
                            rs_extract_browse_items_and_tokens(pJson, webVids, webTokens);
                            if (webVids.count == before && webTokens.count == 0) break;
                            if (pages % 3 == 0 && webVids.count > gFullVideoIDs.count) {
                                @synchronized(gStateLock) {
                                    if ([gCurrentPlaylistID isEqualToString:pidCopy]) [gFullVideoIDs setArray:webVids];
                                }
                                rs_yt_refresh_hud_badge();
                            }
                        }
                    }

                    rs_yt_note([NSString stringWithFormat:@"FullIndex(WEB-Public): %lu vids (key=%@, initTok=%lu, pages=%lu, lastHTTP=%ld)",
                                (unsigned long)webVids.count, webKey.length ? @"YES" : @"NO",
                                (unsigned long)initTokCount, (unsigned long)pages, (long)lastSt]);

                    if (webVids.count > allVids.count) {
                        [allVids setArray:webVids];
                    }
                }
            }

            @synchronized(gStateLock) {
                if ([gCurrentPlaylistID isEqualToString:pidCopy] && allVids.count > gFullVideoIDs.count) {
                    NSString *curVid = (gCurrentVideoPos >= 0 && (NSUInteger)gCurrentVideoPos < gFullVideoIDs.count)
                        ? gFullVideoIDs[(NSUInteger)gCurrentVideoPos]
                        : nil;
                    [gFullVideoIDs setArray:allVids];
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
        if (navCmd) {
            cmdMap[vid] = navCmd;
            if (!gLastNavEndpointTemplate) {
                gLastNavEndpointTemplate = navCmd;
            }
            if (!gInspectedNavCmdOnce) {
                gInspectedNavCmdOnce = YES;
                rs_inspect_class_methods(object_getClass(navCmd), @"navCmd", @[@"watch", @"endpoint", @"video", @"playlist"]);
                id we = rs_safe_obj_getter(navCmd, @"watchEndpoint");
                if (we) {
                    rs_inspect_class_methods(object_getClass(we), @"watchEndpoint", @[@"video", @"playlist", @"index", @"param"]);
                }
            }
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

    rs_yt_note([NSString stringWithFormat:@"%@ => panel=%lu full=%lu pos=#%ld pid=%@",
                sourceTag, (unsigned long)panelVids.count, (unsigned long)gFullVideoIDs.count,
                (long)(gCurrentVideoPos + 1), pid.length ? pid : @"?"]);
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
// Build Authentic YTICommand + YTWatchTransition for ANY Track (1..2,500+)
// ============================================================================
static id _Nullable rs_yt_build_watch_command(NSString *videoId, NSString * _Nullable playlistId, NSUInteger targetPos) {
    if (!videoId.length) return nil;
    id exact = nil;
    id tmpl = nil;
    @synchronized(gStateLock) {
        exact = gPanelNavEndpointByVid[videoId];
        tmpl = gLastNavEndpointTemplate;
    }
    if (exact) return exact;

    if (!tmpl && gLastWatchTransition) {
        tmpl = rs_safe_obj_getter(gLastWatchTransition, @"navigationEndpoint");
    }
    if (!tmpl || ![tmpl conformsToProtocol:@protocol(NSCopying)]) return nil;

    id cmdCopy = [tmpl copy];
    id we = rs_safe_obj_getter(cmdCopy, @"watchEndpoint");
    if (!we) return nil;

    if (!rs_safe_obj_setter(we, @"setVideoId:", videoId)) {
        rs_safe_obj_setter(we, @"setVideoID:", videoId);
    }
    if (playlistId.length > 0) {
        if (!rs_safe_obj_setter(we, @"setPlaylistId:", playlistId)) {
            rs_safe_obj_setter(we, @"setPlaylistID:", playlistId);
        }
    }
    rs_safe_int_setter(we, @"setIndex:", targetPos);
    rs_safe_obj_setter(we, @"setParams:", nil);
    rs_safe_obj_setter(we, @"setPlayerParams:", nil);
    return cmdCopy;
}

static id _Nullable rs_yt_build_watch_transition(NSString *videoId, NSString * _Nullable playlistId, NSUInteger targetPos) {
    id cmd = rs_yt_build_watch_command(videoId, playlistId, targetPos);
    if (!cmd) return nil;

    Class wtCls = NSClassFromString(@"YTWatchTransition");
    if (!wtCls) return nil;

    // Exact signature confirmed from v1.2.9 runtime diagnostics:
    // initWithNavEndpoint:watchEndpointSource:forcePlayerReload:continuePlayback: [@36@0:8@16i24B28B32]
    SEL fullInit = NSSelectorFromString(@"initWithNavEndpoint:watchEndpointSource:forcePlayerReload:continuePlayback:");
    Method mFull = class_getInstanceMethod(wtCls, fullInit);
    if (mFull && method_getNumberOfArguments(mFull) == 6) {
        id tr = ((id (*)(id, SEL, id, int, BOOL, BOOL))objc_msgSend)([wtCls alloc], fullInit, cmd, 0, YES, YES);
        if (tr) return tr;
    }

    // Exact fallback confirmed from v1.2.9 runtime diagnostics:
    // initWithNavEndpoint: [@24@0:8@16]
    SEL simpleInit = NSSelectorFromString(@"initWithNavEndpoint:");
    Method mSimple = class_getInstanceMethod(wtCls, simpleInit);
    if (mSimple && method_getNumberOfArguments(mSimple) == 3) {
        id tr = ((id (*)(id, SEL, id))objc_msgSend)([wtCls alloc], simpleInit, cmd);
        if (tr) return tr;
    }

    return nil;
}

// ============================================================================
// REAL Native Playback Launcher (YTWatchController + YTWatchTransition FIRST!)
// ============================================================================
static BOOL rs_yt_jump_to_video_pos(NSInteger targetPos, BOOL pushHistory) {
    rs_yt_init_globals();

    NSString *targetVid = nil;
    NSString *pid = nil;
    NSNumber *panelSlotNum = nil;
    NSUInteger total = 0;

    @synchronized(gStateLock) {
        total = gFullVideoIDs.count;
        if (total <= 1 || targetPos < 0 || (NSUInteger)targetPos >= total) return NO;
        targetVid = gFullVideoIDs[(NSUInteger)targetPos];
        pid = gCurrentPlaylistID;
        panelSlotNum = gPanelSlotByVid[targetVid];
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
        gSetTransitionFiredDuringJump = NO;
        BOOL played = NO;
        RawShuffleSettings *settings = [RawShuffleSettings shared];

        // TIER 1 (PRIMARY — Works whether playlist drawer is open OR closed, AND for all 1..2,500+ songs!):
        // Build an authentic YTWatchTransition and commit it directly to YTWatchController!
        if (gWatchController) {
            id tr = rs_yt_build_watch_transition(targetVid, pid, (NSUInteger)targetPos);
            if (tr) {
                NSString *trVid = [rs_safe_obj_getter(tr, @"videoID") description] ?: @"?";
                NSString *trPid = [rs_safe_obj_getter(tr, @"playlistID") description] ?: @"?";
                rs_yt_note([NSString stringWithFormat:@"Jump -> YTWatchTransition(vid=%@, pid=%@, pos=#%ld)",
                            trVid, trPid, (long)(targetPos + 1)]);

                SEL prepSel = NSSelectorFromString(@"prepareForWatchTransition:startPlayback:");
                SEL setSel = NSSelectorFromString(@"setWatchTransition:startPlayback:");
                SEL applySel = NSSelectorFromString(@"applyWatchTransition");

                Method mPrep = class_getInstanceMethod(object_getClass(gWatchController), prepSel);
                Method mSet = class_getInstanceMethod(object_getClass(gWatchController), setSel);
                Method mApply = class_getInstanceMethod(object_getClass(gWatchController), applySel);

                if (mPrep && method_getNumberOfArguments(mPrep) == 4) {
                    ((void (*)(id, SEL, id, BOOL))objc_msgSend)(gWatchController, prepSel, tr, YES);
                    [settings recordHookHit:@"Play.Tier1.prepareForWatchTransition"];
                    played = YES;
                }
                if (!gSetTransitionFiredDuringJump && mSet && method_getNumberOfArguments(mSet) == 4) {
                    ((void (*)(id, SEL, id, BOOL))objc_msgSend)(gWatchController, setSel, tr, YES);
                    [settings recordHookHit:@"Play.Tier1.setWatchTransition"];
                    played = YES;
                }
                if (mApply && method_getNumberOfArguments(mApply) == 2) {
                    ((void (*)(id, SEL))objc_msgSend)(gWatchController, applySel);
                    [settings recordHookHit:@"Play.Tier1.applyWatchTransition"];
                    played = YES;
                }
            } else {
                rs_yt_note([NSString stringWithFormat:@"YTWatchTransition build nil for vid=%@ (tmpl=%@)",
                            targetVid, gLastNavEndpointTemplate ? @"OK" : @"nil"]);
            }
        }

        // TIER 2 (Fallback if WatchController wasn't captured yet & playlist drawer is open):
        if (!played && panelSlotNum != nil && gCollectionVC) {
            id cvObj = rs_safe_obj_getter(gCollectionVC, @"collectionView");
            if ([cvObj isKindOfClass:[UICollectionView class]]) {
                UICollectionView *cv = (UICollectionView *)cvObj;
                NSInteger slot = panelSlotNum.integerValue;
                if ([cv numberOfSections] > 0 && slot >= 0 && slot < [cv numberOfItemsInSection:0]) {
                    SEL sel = NSSelectorFromString(@"collectionView:didSelectItemAtIndexPath:");
                    Method m = class_getInstanceMethod(object_getClass(gCollectionVC), sel);
                    if (m && method_getNumberOfArguments(m) == 4) {
                        NSIndexPath *ip = [NSIndexPath indexPathForItem:slot inSection:0];
                        ((void (*)(id, SEL, id, id))objc_msgSend)(gCollectionVC, sel, cv, ip);
                        [settings recordHookHit:@"Play.Tier2.collectionViewDidSelect"];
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
    // 0. Passive API Key & Bearer Capture (NSMutableURLRequest + NSURLSession)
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
    // 1. YTWatchController: capture live watch controller, flowController, delegate & transitions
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
                    if (del) gWatchDelegate = del;
                    if (tr) gLastWatchTransition = tr;
                    if (!gInspectedWatchDelegateOnce) {
                        gInspectedWatchDelegateOnce = YES;
                        if (flow) rs_inspect_class_methods(object_getClass(flow), @"WatchFlowCtrl", @[@"transition", @"load", @"watch", @"play", @"next"]);
                        if (del) rs_inspect_class_methods(object_getClass(del), @"WatchDelegate", @[@"transition", @"load", @"watch", @"play", @"next"]);
                    }
                    [settings recordHookHit:@"YTWatchController.init"];
                }
                return obj;
            }));
            [settings logHook:@"Hooked -[YTWatchController initWithAccountID:watchTransition:flowController:delegate:parentResponder:]"];
        }

        SEL prepSel = NSSelectorFromString(@"prepareForWatchTransition:startPlayback:");
        Method mPrep = class_getInstanceMethod(watchCtrlCls, prepSel);
        if (mPrep && method_getNumberOfArguments(mPrep) == 4) {
            IMP origImp = method_getImplementation(mPrep);
            typedef void (*OrigFn)(id, SEL, id, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mPrep, imp_implementationWithBlock(^(id _self, id transition, BOOL startPlayback) {
                gWatchController = _self;
                if (transition && !gIsRawShuffleJumping) gLastWatchTransition = transition;
                [settings recordHookHit:@"YTWatchController.prepareForWatchTransition:startPlayback:"];
                origFn(_self, prepSel, transition, startPlayback);
            }));
            [settings logHook:@"Hooked -[YTWatchController prepareForWatchTransition:startPlayback:]"];
        }

        SEL setTrSel = NSSelectorFromString(@"setWatchTransition:startPlayback:");
        Method mSetTr = class_getInstanceMethod(watchCtrlCls, setTrSel);
        if (mSetTr && method_getNumberOfArguments(mSetTr) == 4) {
            IMP origImp = method_getImplementation(mSetTr);
            typedef void (*OrigFn)(id, SEL, id, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mSetTr, imp_implementationWithBlock(^(id _self, id transition, BOOL startPlayback) {
                gWatchController = _self;
                if (gIsRawShuffleJumping) gSetTransitionFiredDuringJump = YES;
                if (transition && !gIsRawShuffleJumping) gLastWatchTransition = transition;
                [settings recordHookHit:@"YTWatchController.setWatchTransition:startPlayback:"];
                origFn(_self, setTrSel, transition, startPlayback);
            }));
            [settings logHook:@"Hooked -[YTWatchController setWatchTransition:startPlayback:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 2. YTQueueController: read-only panel index + random end-of-video autoplay transition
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

        SEL autoTrSel = NSSelectorFromString(@"autoplayTransitionForIndex:");
        Method mAT = class_getInstanceMethod(queueCtrlCls, autoTrSel);
        if (mAT && method_getNumberOfArguments(mAT) == 3) {
            IMP origImp = method_getImplementation(mAT);
            typedef id (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mAT, imp_implementationWithBlock(^id(id _self, NSUInteger idx) {
                gQueueController = _self;
                if (gIsRawShuffleJumping) return origFn(_self, autoTrSel, idx);
                [settings recordHookHit:@"YTQueueController.autoplayTransitionForIndex"];
                NSUInteger total = gFullVideoIDs.count;
                if (settings.enabled && total > 1) {
                    NSInteger randPos = rs_yt_pick_random_video_pos(total, gCurrentVideoPos);
                    NSString *randVid = gFullVideoIDs[(NSUInteger)randPos];
                    id customTr = rs_yt_build_watch_transition(randVid, gCurrentPlaylistID, (NSUInteger)randPos);
                    if (customTr) {
                        gCurrentVideoPos = randPos;
                        rs_yt_record_history_pos(randPos);
                        settings.shuffleCount++;
                        [settings recordHookHit:@"YTQueueController.autoplayTransitionForIndex.random"];
                        rs_yt_refresh_hud_badge();
                        return customTr;
                    }
                }
                return origFn(_self, autoTrSel, idx);
            }));
            [settings logHook:@"Hooked -[YTQueueController autoplayTransitionForIndex:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 3. YTPlaylistPanelCollectionViewController & YTPlaylistPanelActionCoordinator
    // -------------------------------------------------------------------------
    Class colVCCls = NSClassFromString(@"YTPlaylistPanelCollectionViewController");
    if (colVCCls) {
        SEL setSel = NSSelectorFromString(@"setSelectedIndex:");
        Method mSet = class_getInstanceMethod(colVCCls, setSel);
        if (mSet && method_getNumberOfArguments(mSet) == 3) {
            IMP origImp = method_getImplementation(mSet);
            typedef void (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mSet, imp_implementationWithBlock(^(id _self, NSUInteger idx) {
                gCollectionVC = _self;
                [settings recordHookHit:@"YTPlaylistPanelCollectionVC.setSelectedIndex"];
                origFn(_self, setSel, idx);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelCollectionViewController setSelectedIndex:]"];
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
    // 5. Intercept playback Next / Previous buttons ONLY
    // -------------------------------------------------------------------------
    unsigned int numClasses = 0;
    Class *classes = objc_copyClassList(&numClasses);
    if (classes) {
        NSArray<NSString *> *nextZeroSels = @[@"didPressNext", @"didTapNext", @"didPressNextButton", @"playNext", @"playNextVideo"];
        NSArray<NSString *> *nextOneObjSels = @[@"didPressNext:", @"didTapNext:", @"didPressNextButton:"];
        NSArray<NSString *> *prevZeroSels = @[@"didPressPrevious", @"didTapPrevious", @"didPressPreviousButton", @"playPrevious", @"playPreviousVideo"];
        NSArray<NSString *> *prevOneObjSels = @[@"didPressPrevious:", @"didTapPrevious:", @"didPressPreviousButton:"];

        for (unsigned int i = 0; i < numClasses; i++) {
            Class cls = classes[i];
            const char *cname = class_getName(cls);
            if (!cname) continue;
            NSString *className = [NSString stringWithUTF8String:cname];

            if (!([className hasPrefix:@"YT"] || [className hasPrefix:@"YTM"])) continue;
            if ([className rangeOfString:@"Creation" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"Editor" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"Upload" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className hasPrefix:@"YTAd"]) {
                continue;
            }
            BOOL relevant =
                [className rangeOfString:@"MainAppControlsOverlay" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"MainAppVideoPlayerOverlay" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"AutoplayAutonav" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"FloatingMiniplayer" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"InlinePlayerBar" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className isEqualToString:@"YTQueueController"];
            if (!relevant) continue;

            unsigned int mCount = 0;
            Method *ownMethods = class_copyMethodList(cls, &mCount);
            if (!ownMethods) continue;

            for (unsigned int j = 0; j < mCount; j++) {
                Method mm = ownMethods[j];
                SEL sel = method_getName(mm);
                const char *sn = sel_getName(sel);
                const char *enc = method_getTypeEncoding(mm);
                if (!sn || !enc || enc[0] != 'v') continue;
                NSString *selStr = [NSString stringWithUTF8String:sn];
                unsigned int nArgs = method_getNumberOfArguments(mm);

                if (nArgs == 2 && [nextZeroSels containsObject:selStr]) {
                    IMP origImp = method_getImplementation(mm);
                    typedef void (*OrigFn)(id, SEL);
                    OrigFn origFn = (OrigFn)origImp;
                    NSString *hitTag = [NSString stringWithFormat:@"%@.NEXT.%@", className, selStr];
                    method_setImplementation(mm, imp_implementationWithBlock(^(id _self) {
                        [settings recordHookHit:hitTag];
                        if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_random_next()) return;
                        origFn(_self, sel);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", className, selStr]];
                } else if (nArgs == 3 && [nextOneObjSels containsObject:selStr]) {
                    char argType[16] = {0};
                    method_getArgumentType(mm, 2, argType, sizeof(argType));
                    if (argType[0] != '@') continue;
                    IMP origImp = method_getImplementation(mm);
                    typedef void (*OrigFn)(id, SEL, id);
                    OrigFn origFn = (OrigFn)origImp;
                    NSString *hitTag = [NSString stringWithFormat:@"%@.NEXT.%@", className, selStr];
                    method_setImplementation(mm, imp_implementationWithBlock(^(id _self, id arg) {
                        [settings recordHookHit:hitTag];
                        if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_random_next()) return;
                        origFn(_self, sel, arg);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", className, selStr]];
                } else if (nArgs == 2 && [prevZeroSels containsObject:selStr]) {
                    IMP origImp = method_getImplementation(mm);
                    typedef void (*OrigFn)(id, SEL);
                    OrigFn origFn = (OrigFn)origImp;
                    NSString *hitTag = [NSString stringWithFormat:@"%@.PREV.%@", className, selStr];
                    method_setImplementation(mm, imp_implementationWithBlock(^(id _self) {
                        [settings recordHookHit:hitTag];
                        if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_prev()) return;
                        origFn(_self, sel);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", className, selStr]];
                } else if (nArgs == 3 && [prevOneObjSels containsObject:selStr]) {
                    char argType[16] = {0};
                    method_getArgumentType(mm, 2, argType, sizeof(argType));
                    if (argType[0] != '@') continue;
                    IMP origImp = method_getImplementation(mm);
                    typedef void (*OrigFn)(id, SEL, id);
                    OrigFn origFn = (OrigFn)origImp;
                    NSString *hitTag = [NSString stringWithFormat:@"%@.PREV.%@", className, selStr];
                    method_setImplementation(mm, imp_implementationWithBlock(^(id _self, id arg) {
                        [settings recordHookHit:hitTag];
                        if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_prev()) return;
                        origFn(_self, sel, arg);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", className, selStr]];
                }
            }
            free(ownMethods);
        }
        free(classes);
    }

    // -------------------------------------------------------------------------
    // 6. Track Now Playing transitions for Reduce Session Repeats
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
    [out appendFormat:@"=== RawShuffleYT v1.2.10 (YTWatchController Random Jump) Diagnostics ===\n"];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | Random Jumps: %lu\n",
     s.enabled ? @"YES" : @"NO", s.reduceRepeats ? @"YES" : @"NO", (unsigned long)s.shuffleCount];
    [out appendFormat:@"Full Playlist: %lu | Panel Window: %lu | Pos: #%ld | History: %lu\n",
     (unsigned long)gFullVideoIDs.count,
     (unsigned long)gPanelVideoIDs.count,
     (long)(gCurrentVideoPos + 1),
     (unsigned long)gHistoryStack.count];
    [out appendFormat:@"Controllers: WatchCtrl=%@ Flow=%@ Del=%@ ColVC=%@ | Auth: Bearer=%@ Key=%@\n\n",
     gWatchController ? @"OK" : @"nil",
     gWatchFlowController ? @"OK" : @"nil",
     gWatchDelegate ? @"OK" : @"nil",
     gCollectionVC ? @"OK" : @"nil",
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
