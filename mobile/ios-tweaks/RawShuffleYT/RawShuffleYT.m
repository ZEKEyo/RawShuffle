// RawShuffleYT.m — Order-Preserving Full-Playlist (2,500+) CSPRNG Random-Jump Tweak for YouTube iOS (v21.45.4 / YouMod)
// - Full 2,500+ playlist indexing (authenticated IOS browse + WEB fallback)
// - Native playback via YTWatchFlowController while preserving exact 1..N playlist order
// - Clean 0:00 start on every random jump (fresh YTIWatchEndpoint + continuePlayback=NO + player seekToTime:0.0)
// - Live playlist header counter sync (updates YouTube's native "201/2472" header to the real "#X/N" position)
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
static __weak id gPlayerViewController = nil;
static __weak id gPlaylistPanelView = nil;

// Original IMPs for YTWatchFlowController
typedef void (*RSFlowUpdateFn)(id, SEL, id, id, id);
typedef BOOL (*RSFlowBoolFn)(id, SEL);
typedef void (*RSFlowVoidFn)(id, SEL);
static RSFlowUpdateFn gOrigFlowUpdateEndpoints = NULL;
static RSFlowBoolFn gOrigFlowPlayNext = NULL;
static RSFlowBoolFn gOrigFlowPlayPrev = NULL;
static RSFlowVoidFn gOrigFlowPlayAutoplay = NULL;

// Authentic YTICommand fallback template
static id gGoldenNextEndpoint = nil;
static id gLastNavEndpointTemplate = nil;
static id gLastWatchTransition = nil;

// Read-only ordered playlist state
static NSString *gCurrentPlaylistID = nil;
static NSMutableArray<NSString *> *gFullVideoIDs = nil;
static NSMutableDictionary<NSString *, NSDictionary<NSString *, NSString *> *> *gTrackMetaByVid = nil;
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
static BOOL gNeedsSeekZeroAfterJump = NO;
static CFAbsoluteTime gLastJumpTimestamp = 0;
static NSMutableArray<NSString *> *gDiagNotes = nil;
static BOOL gLoggedPlayerSeekInfoOnce = NO;

static void rs_yt_init_globals(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        gStateLock = [[NSObject alloc] init];
        gFullVideoIDs = [NSMutableArray array];
        gTrackMetaByVid = [NSMutableDictionary dictionary];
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
        if (gDiagNotes.count < 55 && ![gDiagNotes containsObject:note]) {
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

static double rs_safe_double_getter(id _Nullable obj, NSString *selName, double defaultVal) {
    if (!obj || !selName.length) return defaultVal;
    SEL sel = NSSelectorFromString(selName);
    if (![obj respondsToSelector:sel]) return defaultVal;
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 2) return defaultVal;
    const char *enc = method_getTypeEncoding(m);
    if (!enc) return defaultVal;
    if (enc[0] == 'd') return ((double (*)(id, SEL))objc_msgSend)(obj, sel);
    if (enc[0] == 'f') return (double)((float (*)(id, SEL))objc_msgSend)(obj, sel);
    return defaultVal;
}

static BOOL rs_safe_obj_setter(id _Nullable obj, NSString *selName, NSString * _Nullable kvcKey, id _Nullable val) {
    if (!obj || !selName.length) return NO;
    SEL sel = NSSelectorFromString(selName);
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
        @try { [obj setValue:val forKey:kvcKey]; return YES; } @catch (__unused NSException *ex) {}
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
        @try { [obj setValue:@(val) forKey:kvcKey]; return YES; } @catch (__unused NSException *ex) {}
    }
    return NO;
}

static BOOL rs_safe_double_setter(id _Nullable obj, NSString *selName, double val) {
    if (!obj || !selName.length) return NO;
    SEL sel = NSSelectorFromString(selName);
    if (![obj respondsToSelector:sel]) return NO;
    Method m = class_getInstanceMethod(object_getClass(obj), sel);
    if (!m || method_getNumberOfArguments(m) != 3) return NO;
    const char *ret = method_getTypeEncoding(m);
    if (!ret || ret[0] != 'v') return NO;
    char argType[16] = {0};
    method_getArgumentType(m, 2, argType, sizeof(argType));
    if (argType[0] == 'd') { ((void (*)(id, SEL, double))objc_msgSend)(obj, sel, val); return YES; }
    if (argType[0] == 'f') { ((void (*)(id, SEL, float))objc_msgSend)(obj, sel, (float)val); return YES; }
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

// Safely seek the live YouTube player to 0.0 seconds (fixes previous-track timestamp carryover!)
static BOOL rs_yt_seek_player_to_zero(id _Nullable playerHint, NSString *reason) {
    NSMutableArray *targets = [NSMutableArray array];
    if (playerHint) [targets addObject:playerHint];
    if (gPlayerViewController) [targets addObject:gPlayerViewController];
    if (gWatchController) {
        id pvc = rs_safe_obj_getter(gWatchController, @"playerViewController")
              ?: rs_safe_obj_getter(gWatchController, @"playbackController");
        if (pvc) [targets addObject:pvc];
        id wvc = rs_safe_obj_getter(gWatchController, @"watchViewController");
        if (wvc) {
            id wpvc = rs_safe_obj_getter(wvc, @"playerViewController");
            if (wpvc) [targets addObject:wpvc];
        }
    }

    NSArray<NSString *> *seekSels = @[@"seekToTime:", @"scrubToTime:", @"seekToEndOfMedia:"];
    for (id obj in targets) {
        for (NSString *sName in @[@"seekToTime:", @"scrubToTime:"]) {
            if (rs_safe_double_setter(obj, sName, 0.0)) {
                [[RawShuffleSettings shared] recordHookHit:[NSString stringWithFormat:@"SeekZero.%@", reason]];
                return YES;
            }
        }
        // Check 2-arg seekToTime:seekSource: [v28@0:8d16i24] or [v32@0:8d16q24]
        SEL s2 = NSSelectorFromString(@"seekToTime:seekSource:");
        if ([obj respondsToSelector:s2]) {
            Method m = class_getInstanceMethod(object_getClass(obj), s2);
            if (m && method_getNumberOfArguments(m) == 4) {
                char a2[16] = {0}, a3[16] = {0};
                method_getArgumentType(m, 2, a2, sizeof(a2));
                method_getArgumentType(m, 3, a3, sizeof(a3));
                if (a2[0] == 'd' && (a3[0] == 'i' || a3[0] == 'q' || a3[0] == 'I' || a3[0] == 'Q')) {
                    if (a3[0] == 'i' || a3[0] == 'I') {
                        ((void (*)(id, SEL, double, int))objc_msgSend)(obj, s2, 0.0, 0);
                    } else {
                        ((void (*)(id, SEL, double, long long))objc_msgSend)(obj, s2, 0.0, 0);
                    }
                    [[RawShuffleSettings shared] recordHookHit:[NSString stringWithFormat:@"SeekZero2.%@", reason]];
                    return YES;
                }
            }
        }
        if (!gLoggedPlayerSeekInfoOnce) {
            gLoggedPlayerSeekInfoOnce = YES;
            Class cls = object_getClass(obj);
            unsigned int mc = 0;
            Method *ms = class_copyMethodList(cls, &mc);
            NSMutableArray<NSString *> *found = [NSMutableArray array];
            for (unsigned int i = 0; i < mc && found.count < 12; i++) {
                const char *sn = sel_getName(method_getName(ms[i]));
                if (!sn) continue;
                NSString *ss = [NSString stringWithUTF8String:sn];
                if ([ss rangeOfString:@"seek" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                    [ss rangeOfString:@"mediaTime" options:NSCaseInsensitiveSearch].location != NSNotFound) {
                    const char *enc = method_getTypeEncoding(ms[i]) ?: "?";
                    [found addObject:[NSString stringWithFormat:@"%@[%s]", ss, enc]];
                }
            }
            if (ms) free(ms);
            if (found.count > 0) {
                rs_yt_note([NSString stringWithFormat:@"PlayerSeekSels(%@): %@", NSStringFromClass(cls), [found componentsJoinedByString:@", "]]);
            }
        }
    }
    (void)seekSels;
    return NO;
}

static NSString *rs_yt_format_real_count_text(NSString * _Nullable origText) {
    NSUInteger total = 0;
    NSInteger pos = -1;
    @synchronized(gStateLock) {
        total = gFullVideoIDs.count;
        pos = gCurrentVideoPos;
    }
    if (pos < 0 || total == 0) return origText ?: @"";
    NSString *replacement = [NSString stringWithFormat:@"%ld/%lu", (long)(pos + 1), (unsigned long)total];
    if (!origText.length) return replacement;

    NSRegularExpression *rx = [NSRegularExpression regularExpressionWithPattern:@"\\b\\d+\\s*/\\s*\\d+\\b" options:0 error:nil];
    NSTextCheckingResult *m = [rx firstMatchInString:origText options:0 range:NSMakeRange(0, origText.length)];
    if (m && m.range.location != NSNotFound) {
        return [origText stringByReplacingCharactersInRange:m.range withString:replacement];
    }
    return replacement;
}


static CFAbsoluteTime gLastHeaderSweepTimestamp = 0;
static BOOL gLoggedHeaderLabelOnce = NO;

static NSString * _Nullable rs_yt_replace_ratio_if_playlist_counter(NSString *text, NSUInteger realTotal, NSInteger realPos) {
    if (!text.length || realPos < 0 || realTotal < 2) return nil;
    static NSRegularExpression *rx = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        rx = [NSRegularExpression regularExpressionWithPattern:@"(\\d+)\\s*/\\s*(\\d+)" options:0 error:nil];
    });
    NSTextCheckingResult *m = [rx firstMatchInString:text options:0 range:NSMakeRange(0, text.length)];
    if (!m || m.numberOfRanges < 3) return nil;

    NSInteger num = [[text substringWithRange:[m rangeAtIndex:1]] integerValue];
    NSInteger den = [[text substringWithRange:[m rangeAtIndex:2]] integerValue];

    // Safety guard: only rewrite ratios whose denominator is a playlist-sized count (>= 50 and near realTotal)
    // so we never touch unrelated counters like "1/5" ads or "2/3" badges!
    if (den < 50) return nil;
    if (realTotal > 200) {
        NSInteger lower = (NSInteger)(realTotal * 0.70);
        NSInteger upper = (NSInteger)(realTotal * 1.45) + 150;
        if (den < lower || den > upper) return nil;
    }

    NSString *targetRatio = [NSString stringWithFormat:@"%ld/%lu", (long)(realPos + 1), (unsigned long)realTotal];
    if (num == (realPos + 1) && (NSUInteger)den == realTotal) {
        return nil; // Already accurate!
    }
    return [text stringByReplacingCharactersInRange:m.range withString:targetRatio];
}

static BOOL rs_yt_view_is_inside_playlist_header(UIView *v) {
    UIView *cur = v;
    for (int depth = 0; cur && depth < 7; depth++) {
        NSString *cn = NSStringFromClass([cur class]) ?: @"";
        if ([cn rangeOfString:@"Playlist" options:NSCaseInsensitiveSearch].location != NSNotFound ||
            [cn rangeOfString:@"EngagementPanel" options:NSCaseInsensitiveSearch].location != NSNotFound ||
            [cn rangeOfString:@"PanelHeader" options:NSCaseInsensitiveSearch].location != NSNotFound ||
            [cn rangeOfString:@"Queue" options:NSCaseInsensitiveSearch].location != NSNotFound) {
            return YES;
        }
        cur = cur.superview;
    }
    return NO;
}

static void rs_yt_update_label_preserving_attrs(UILabel *label, NSString *newStr, NSString *origStr) {
    if (label.attributedText.length > 0) {
        NSMutableAttributedString *mut = [label.attributedText mutableCopy];
        NSRegularExpression *rx = [NSRegularExpression regularExpressionWithPattern:@"\\d+\\s*/\\s*\\d+" options:0 error:nil];
        NSTextCheckingResult *m = [rx firstMatchInString:mut.string options:0 range:NSMakeRange(0, mut.string.length)];
        NSRegularExpression *rxNew = [NSRegularExpression regularExpressionWithPattern:@"\\d+/\\d+" options:0 error:nil];
        NSTextCheckingResult *mNew = [rxNew firstMatchInString:newStr options:0 range:NSMakeRange(0, newStr.length)];
        if (m && mNew) {
            NSString *ratioOnly = [newStr substringWithRange:mNew.range];
            NSDictionary *attrs = [mut attributesAtIndex:m.range.location effectiveRange:NULL];
            NSAttributedString *rep = [[NSAttributedString alloc] initWithString:ratioOnly attributes:attrs];
            [mut replaceCharactersInRange:m.range withAttributedString:rep];
            label.attributedText = mut;
        } else {
            label.text = newStr;
        }
    } else {
        label.text = newStr;
    }
    [label sizeToFit];
    [label setNeedsLayout];
    [label.superview setNeedsLayout];

    if (!gLoggedHeaderLabelOnce) {
        gLoggedHeaderLabelOnce = YES;
        rs_yt_note([NSString stringWithFormat:@"HeaderLabelSync: %@ in %@ ('%@' -> '%@')",
                    NSStringFromClass([label class]),
                    NSStringFromClass([label.superview class]),
                    origStr, newStr]);
    }
    [[RawShuffleSettings shared] recordHookHit:@"HeaderLabelSync.updated"];
}

static void rs_yt_walk_views_for_header_counter(UIView *view, NSUInteger realTotal, NSInteger realPos, int depth) {
    if (!view || view.hidden || view.alpha < 0.01 || depth > 22) return;
    // Skip our own floating pill
    if ([[RawShuffleHUD shared] isHUDView:view]) return;

    if ([view isKindOfClass:[UILabel class]]) {
        UILabel *lbl = (UILabel *)view;
        NSString *txt = lbl.attributedText.string ?: lbl.text;
        if (txt.length >= 4 && txt.length <= 120 && [txt containsString:@"/"]) {
            NSString *updated = rs_yt_replace_ratio_if_playlist_counter(txt, realTotal, realPos);
            if (updated && (rs_yt_view_is_inside_playlist_header(lbl) || [txt rangeOfString:@"^\\s*\\d+\\s*/\\s*\\d+\\s*$" options:NSRegularExpressionSearch].location != NSNotFound)) {
                rs_yt_update_label_preserving_attrs(lbl, updated, txt);
            }
        }
    } else {
        // Also support Texture / Elements ASTextNode backed views (asyncdisplaykit_node)
        id node = rs_safe_obj_getter(view, @"asyncdisplaykit_node");
        if (node) {
            id attrObj = rs_safe_obj_getter(node, @"attributedText");
            if ([attrObj isKindOfClass:[NSAttributedString class]]) {
                NSAttributedString *attr = (NSAttributedString *)attrObj;
                NSString *txt = attr.string;
                if (txt.length >= 4 && txt.length <= 120 && [txt containsString:@"/"]) {
                    NSString *updated = rs_yt_replace_ratio_if_playlist_counter(txt, realTotal, realPos);
                    if (updated && rs_yt_view_is_inside_playlist_header(view)) {
                        NSMutableAttributedString *mut = [attr mutableCopy];
                        NSRegularExpression *rx = [NSRegularExpression regularExpressionWithPattern:@"\\d+\\s*/\\s*\\d+" options:0 error:nil];
                        NSTextCheckingResult *m = [rx firstMatchInString:mut.string options:0 range:NSMakeRange(0, mut.string.length)];
                        NSRegularExpression *rxNew = [NSRegularExpression regularExpressionWithPattern:@"\\d+/\\d+" options:0 error:nil];
                        NSTextCheckingResult *mNew = [rxNew firstMatchInString:updated options:0 range:NSMakeRange(0, updated.length)];
                        if (m && mNew) {
                            NSString *ratioOnly = [updated substringWithRange:mNew.range];
                            NSDictionary *attrs = [mut attributesAtIndex:m.range.location effectiveRange:NULL];
                            [mut replaceCharactersInRange:m.range withAttributedString:[[NSAttributedString alloc] initWithString:ratioOnly attributes:attrs]];
                            if (rs_safe_obj_setter(node, @"setAttributedText:", @"attributedText", [mut copy])) {
                                [[RawShuffleSettings shared] recordHookHit:@"HeaderASTextNodeSync.updated"];
                                if (!gLoggedHeaderLabelOnce) {
                                    gLoggedHeaderLabelOnce = YES;
                                    rs_yt_note([NSString stringWithFormat:@"HeaderNodeSync: %@ ('%@' -> '%@')",
                                                NSStringFromClass([node class]), txt, updated]);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    for (UIView *sub in view.subviews) {
        rs_yt_walk_views_for_header_counter(sub, realTotal, realPos, depth + 1);
    }
}

static void rs_yt_sync_visible_playlist_header_labels(BOOL forceNow) {
    RawShuffleSettings *settings = [RawShuffleSettings shared];
    if (!settings.enabled) return;

    NSUInteger realTotal = 0;
    NSInteger realPos = -1;
    @synchronized(gStateLock) {
        realTotal = gFullVideoIDs.count;
        realPos = gCurrentVideoPos;
    }
    if (realPos < 0 || realTotal <= 1) return;

    CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
    if (!forceNow && (now - gLastHeaderSweepTimestamp) < 0.25) return;
    gLastHeaderSweepTimestamp = now;

    dispatch_block_t sweep = ^{
        for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
            if (scene.activationState != UISceneActivationStateForegroundActive) continue;
            if (![scene isKindOfClass:[UIWindowScene class]]) continue;
            UIWindowScene *ws = (UIWindowScene *)scene;
            for (UIWindow *w in ws.windows) {
                if (w.hidden || w.alpha < 0.01) continue;
                rs_yt_walk_views_for_header_counter(w, realTotal, realPos, 0);
            }
        }
    };

    if ([NSThread isMainThread]) {
        sweep();
    } else {
        dispatch_async(dispatch_get_main_queue(), sweep);
    }
}

static void rs_yt_schedule_header_sync(void) {
    rs_yt_sync_visible_playlist_header_labels(YES);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.18 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        rs_yt_sync_visible_playlist_header_labels(YES);
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.65 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        rs_yt_sync_visible_playlist_header_labels(YES);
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
// Full 2,500+ Playlist Background Indexer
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

static NSString *rs_json_text(id _Nullable obj) {
    if (!obj) return @"";
    if ([obj isKindOfClass:[NSString class]]) return [(NSString *)obj stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if ([obj isKindOfClass:[NSDictionary class]]) {
        NSDictionary *d = (NSDictionary *)obj;
        if ([d[@"simpleText"] isKindOfClass:[NSString class]]) return d[@"simpleText"];
        if ([d[@"content"] isKindOfClass:[NSString class]]) return d[@"content"];
        if ([d[@"runs"] isKindOfClass:[NSArray class]]) {
            NSMutableString *sb = [NSMutableString string];
            for (id run in (NSArray *)d[@"runs"]) {
                if ([run isKindOfClass:[NSDictionary class]] && [run[@"text"] isKindOfClass:[NSString class]]) {
                    [sb appendString:run[@"text"]];
                }
            }
            return [sb stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        }
    }
    return @"";
}

static NSString *rs_proto_text(id _Nullable obj) {
    if (!obj) return @"";
    if ([obj isKindOfClass:[NSString class]]) return (NSString *)obj;
    if ([obj isKindOfClass:[NSAttributedString class]]) return [(NSAttributedString *)obj string] ?: @"";
    id simple = rs_safe_obj_getter(obj, @"simpleText");
    if ([simple isKindOfClass:[NSString class]] && [(NSString *)simple length] > 0) return (NSString *)simple;
    id runs = rs_safe_obj_getter(obj, @"runsArray") ?: rs_safe_obj_getter(obj, @"runs");
    if ([runs isKindOfClass:[NSArray class]] && [(NSArray *)runs count] > 0) {
        NSMutableString *sb = [NSMutableString string];
        for (id r in (NSArray *)runs) {
            id t = rs_safe_obj_getter(r, @"text");
            if ([t isKindOfClass:[NSString class]]) [sb appendString:(NSString *)t];
        }
        if (sb.length > 0) return [sb stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    }
    id str = rs_safe_obj_getter(obj, @"stringWithFormat") ?: rs_safe_obj_getter(obj, @"string");
    if ([str isKindOfClass:[NSString class]]) return (NSString *)str;
    return @"";
}

static void rs_store_track_meta(NSString * _Nullable vid, NSString * _Nullable title, NSString * _Nullable artist, NSString * _Nullable duration) {
    if (!rs_is_valid_yt_vid(vid)) return;
    NSString *t = [title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] ?: @"";
    NSString *a = [artist stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] ?: @"";
    NSString *d = [duration stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] ?: @"";
    if (!t.length && !a.length && !d.length) return;
    @synchronized(gStateLock) {
        NSDictionary<NSString *, NSString *> *existing = gTrackMetaByVid[vid];
        NSMutableDictionary<NSString *, NSString *> *merged = existing ? [existing mutableCopy] : [NSMutableDictionary dictionary];
        if (t.length > 0 && (!merged[@"title"].length || t.length > merged[@"title"].length)) merged[@"title"] = t;
        if (a.length > 0 && !merged[@"artist"].length) merged[@"artist"] = a;
        if (d.length > 0 && !merged[@"duration"].length) merged[@"duration"] = d;
        gTrackMetaByVid[vid] = [merged copy];
    }
}

static void rs_add_unique_vid(NSString *vid, NSMutableArray<NSString *> *vidsOut, NSMutableSet<NSString *> *seenVids) {
    if (!rs_is_valid_yt_vid(vid)) return;
    if (![seenVids containsObject:vid]) {
        [seenVids addObject:vid];
        [vidsOut addObject:vid];
    }
}

// First metadata row of a lockupMetadataViewModel is the channel / artist.
static NSString *rs_lockup_artist(NSDictionary *lmeta) {
    NSDictionary *cmeta = lmeta[@"metadata"];
    NSDictionary *cmvm = [cmeta isKindOfClass:[NSDictionary class]] ? cmeta[@"contentMetadataViewModel"] : nil;
    NSArray *rows = [cmvm isKindOfClass:[NSDictionary class]] ? cmvm[@"metadataRows"] : nil;
    if (![rows isKindOfClass:[NSArray class]] || rows.count == 0) return @"";
    NSDictionary *row0 = [rows[0] isKindOfClass:[NSDictionary class]] ? rows[0] : nil;
    NSArray *parts = row0[@"metadataParts"];
    if (![parts isKindOfClass:[NSArray class]] || parts.count == 0 || ![parts[0] isKindOfClass:[NSDictionary class]]) return @"";
    return rs_json_text(parts[0][@"text"]);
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

    for (NSString *rKey in @[@"playlistVideoRenderer", @"playlistPanelVideoRenderer", @"compactVideoRenderer", @"videoWithContextRenderer", @"gridVideoRenderer"]) {
        NSDictionary *r = dict[rKey];
        if ([r isKindOfClass:[NSDictionary class]]) {
            NSString *vid = r[@"videoId"];
            rs_add_unique_vid(vid, vidsOut, seenVids);
            if (rs_is_valid_yt_vid(vid)) {
                NSString *title = rs_json_text(r[@"title"]);
                if (!title.length) title = rs_json_text(r[@"headline"]);
                NSString *artist = rs_json_text(r[@"shortBylineText"]);
                if (!artist.length) artist = rs_json_text(r[@"longBylineText"]);
                if (!artist.length) artist = rs_json_text(r[@"ownerText"]);
                NSString *dur = rs_json_text(r[@"lengthText"]);
                rs_store_track_meta(vid, title, artist, dur);
            }
        }
    }

    NSDictionary *lv = dict[@"lockupViewModel"];
    if ([lv isKindOfClass:[NSDictionary class]]) {
        NSString *vid = lv[@"contentId"];
        rs_add_unique_vid(vid, vidsOut, seenVids);
        if (rs_is_valid_yt_vid(vid)) {
            NSDictionary *meta = lv[@"metadata"];
            NSDictionary *lmeta = [meta isKindOfClass:[NSDictionary class]] ? meta[@"lockupMetadataViewModel"] : nil;
            if ([lmeta isKindOfClass:[NSDictionary class]]) {
                NSString *title = rs_json_text(lmeta[@"title"]);
                NSString *artist = rs_lockup_artist(lmeta);
                rs_store_track_meta(vid, title, artist, @"");
            }
        }
    }

    // Native iOS client rows (elementRenderer > videoWithContextModel): the video ID only appears in
    // the tap command, so take it from the row's watch URL and read title/channel/duration here.
    NSDictionary *vwc = dict[@"videoWithContextData"];
    NSDictionary *vd = [vwc isKindOfClass:[NSDictionary class]] ? vwc[@"videoData"] : nil;
    if ([vd isKindOfClass:[NSDictionary class]]) {
        NSString *vid = rs_regex_group1(rs_json_text(vd[@"dragAndDropUrl"]), @"[?&]v=([0-9A-Za-z_-]{11})");
        NSDictionary *lm = vd[@"lockupMetadata"];
        NSDictionary *lmeta = [lm isKindOfClass:[NSDictionary class]] ? lm[@"lockupMetadataViewModel"] : nil;
        NSDictionary *thumb = vd[@"thumbnail"];
        NSString *title = @"";
        NSString *artist = @"";
        if ([lmeta isKindOfClass:[NSDictionary class]]) {
            title = rs_json_text(lmeta[@"title"]);
            artist = rs_lockup_artist(lmeta);
        }
        NSString *dur = [thumb isKindOfClass:[NSDictionary class]] ? rs_json_text(thumb[@"timestampText"]) : @"";
        rs_store_track_meta(vid, title, artist, dur);
    }

    NSDictionary *we = dict[@"watchEndpoint"];
    if ([we isKindOfClass:[NSDictionary class]]) {
        NSString *vid = we[@"videoId"];
        NSString *epid = we[@"playlistId"];
        if (rs_is_valid_yt_vid(vid)) {
            // iOS watch endpoints also carry the title and channel directly.
            rs_store_track_meta(vid, rs_json_text(we[@"videoTitle"]), rs_json_text(we[@"ownerDisplayName"]), @"");
            if (!targetPidNorm.length || !epid.length || [rs_normalize_pid(epid) isEqualToString:targetPidNorm]) {
                rs_add_unique_vid(vid, vidsOut, seenVids);
            }
        }
    }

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
    if (vids.count == 0) return vids;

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

    NSUInteger titled = 0;
    @synchronized(gStateLock) {
        for (NSString *v in vids) {
            if (gTrackMetaByVid[v][@"title"].length > 0) titled++;
        }
    }
    rs_yt_note([NSString stringWithFormat:@"FullIndex(%@): %lu vids (%lu titled) across %lu pages (HTTP %ld)",
                label, (unsigned long)vids.count, (unsigned long)titled, (unsigned long)pages, (long)status]);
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
                    if (webVids.count > bestVids.count) bestVids = webVids;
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

        NSString *pTitle = rs_proto_text(rs_safe_obj_getter(v, @"title"));
        NSString *pArtist = rs_proto_text(rs_safe_obj_getter(v, @"shortBylineText"));
        if (!pArtist.length) pArtist = rs_proto_text(rs_safe_obj_getter(v, @"longBylineText"));
        NSString *pDur = rs_proto_text(rs_safe_obj_getter(v, @"lengthText"));
        rs_store_track_meta(vid, pTitle, pArtist, pDur);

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

    rs_yt_note([NSString stringWithFormat:@"%@ => panel=%lu full=%lu pos=#%ld",
                sourceTag, (unsigned long)panelVids.count, (unsigned long)gFullVideoIDs.count,
                (long)(gCurrentVideoPos + 1)]);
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
// Build Brand-New Clean YTICommand + YTIWatchEndpoint (Zero Timestamp Leakage!)
// ============================================================================
static id _Nullable rs_yt_build_clean_watch_command(NSString *videoId, NSString * _Nullable playlistId, NSUInteger targetPos) {
    if (!videoId.length) return nil;

    // 1. Prefer a brand-new clean YTICommand + YTIWatchEndpoint so ZERO stale startTimeSeconds / playerParams
    //    can ever carry over from the previous track!
    Class cmdCls = NSClassFromString(@"YTICommand");
    Class weCls = NSClassFromString(@"YTIWatchEndpoint");
    id cmd = nil;
    id we = nil;

    if (cmdCls && weCls) {
        cmd = [[cmdCls alloc] init];
        we = [[weCls alloc] init];
    }

    // Fallback to copying a template only if direct class init failed
    if (!cmd || !we) {
        id tmpl = gGoldenNextEndpoint ?: gLastNavEndpointTemplate ?: rs_safe_obj_getter(gLastWatchTransition, @"navigationEndpoint");
        if (tmpl && [tmpl conformsToProtocol:@protocol(NSCopying)]) {
            cmd = [tmpl copy];
            id oldWe = rs_safe_obj_getter(cmd, @"watchEndpoint");
            we = (oldWe && [oldWe conformsToProtocol:@protocol(NSCopying)]) ? [oldWe copy] : (weCls ? [[weCls alloc] init] : nil);
        }
    }

    if (!cmd || !we) return nil;

    rs_safe_obj_setter(we, @"setVideoId:", @"videoId", videoId);
    if (playlistId.length > 0) {
        rs_safe_obj_setter(we, @"setPlaylistId:", @"playlistId", rs_normalize_pid(playlistId));
    }
    rs_safe_int_setter(we, @"setIndex:", @"index", targetPos);
    rs_safe_obj_setter(we, @"setParams:", @"params", nil);
    rs_safe_obj_setter(we, @"setWatchNextParams:", @"watchNextParams", nil);
    rs_safe_obj_setter(we, @"setPlayerParams:", @"playerParams", nil);
    rs_safe_obj_setter(we, @"setPlayerExtraURLParams:", @"playerExtraURLParams", nil);

    // Explicitly zero startTimeSeconds / startTime on YTIWatchEndpoint (handles float or double GPB fields)
    rs_safe_double_setter(we, @"setStartTimeSeconds:", 0.0);
    rs_safe_double_setter(we, @"setStartTime:", 0.0);

    rs_safe_obj_setter(cmd, @"setWatchEndpoint:", @"watchEndpoint", we);

    NSString *checkVid = rs_yt_cmd_video_id(cmd);
    if (![checkVid isEqualToString:videoId]) {
        rs_yt_note([NSString stringWithFormat:@"WARN: clean cmd mismatch want=%@ got=%@", videoId, checkVid ?: @"nil"]);
        return nil;
    }
    return cmd;
}

// ============================================================================
// REAL Native Playback via YTWatchFlowController (Starts at 0:00 + Syncs Header!)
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
    gNeedsSeekZeroAfterJump = YES;
    [RawShuffleSettings shared].shuffleCount++;

    dispatch_block_t executePlay = ^{
        gIsRawShuffleJumping = YES;
        BOOL played = NO;
        RawShuffleSettings *settings = [RawShuffleSettings shared];

        // Reset current player time to 0.0 BEFORE triggering transition so YouTube cannot inherit 2:30!
        rs_yt_seek_player_to_zero(nil, @"preJump");

        id targetCmd = rs_yt_build_clean_watch_command(targetVid, pid, (NSUInteger)targetPos);
        id prevCmd = (prevVid.length && prevPos >= 0)
            ? rs_yt_build_clean_watch_command(prevVid, pid, (NSUInteger)prevPos)
            : nil;

        NSString *cmdVid = rs_yt_cmd_video_id(targetCmd) ?: @"?";

        if (targetCmd && gWatchFlowController && gOrigFlowUpdateEndpoints && gOrigFlowPlayNext) {
            SEL updSel = NSSelectorFromString(@"updateNextVideoEndpoint:prevVideoEndpoint:autoplayVideoEndpoint:");
            SEL nextSel = NSSelectorFromString(@"playNextVideo");

            gOrigFlowUpdateEndpoints(gWatchFlowController, updSel, targetCmd, prevCmd, targetCmd);
            BOOL ok = gOrigFlowPlayNext(gWatchFlowController, nextSel);

            [settings recordHookHit:(ok ? @"Play.Flow.playNextVideo.YES" : @"Play.Flow.playNextVideo.NO")];
            rs_yt_note([NSString stringWithFormat:@"FlowJump -> %@ (vid=%@, pos=#%ld/%lu)",
                        ok ? @"YES" : @"NO", cmdVid, (long)(targetPos + 1), (unsigned long)total]);
            played = ok;
        }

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

        // Belt-and-suspenders post-jump seek check in case player loads asynchronously
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.45 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            if (gNeedsSeekZeroAfterJump && (CFAbsoluteTimeGetCurrent() - gLastJumpTimestamp) < 5.0) {
                double mt = rs_safe_double_getter(gPlayerViewController, @"currentVideoMediaTime", -1.0);
                if (mt < 0) mt = rs_safe_double_getter(gPlayerViewController, @"mediaTime", -1.0);
                if (mt < 0 || mt > 1.2) {
                    if (rs_yt_seek_player_to_zero(nil, @"postJumpTimer")) {
                        gNeedsSeekZeroAfterJump = NO;
                    }
                }
            }
        });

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
    // 1. YTWatchFlowController (Playback Engine + Clean 0:00 Start on Load)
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
                if (nextEp && !gIsRawShuffleJumping && rs_yt_cmd_video_id(nextEp).length == 11) {
                    gGoldenNextEndpoint = nextEp;
                }
                gOrigFlowUpdateEndpoints(_self, updSel, nextEp, prevEp, autoEp);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController updateNextVideoEndpoint:...]"];
        }

        SEL nextSel = NSSelectorFromString(@"playNextVideo");
        Method mNext = class_getInstanceMethod(flowCls, nextSel);
        if (mNext && method_getNumberOfArguments(mNext) == 2) {
            gOrigFlowPlayNext = (RSFlowBoolFn)method_getImplementation(mNext);
            method_setImplementation(mNext, imp_implementationWithBlock(^BOOL(id _self) {
                gWatchFlowController = _self;
                if (gIsRawShuffleJumping) return gOrigFlowPlayNext(_self, nextSel);
                [settings recordHookHit:@"YTWatchFlowController.playNextVideo"];
                if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_random_next()) return YES;
                return gOrigFlowPlayNext(_self, nextSel);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController playNextVideo]"];
        }

        SEL prevSel = NSSelectorFromString(@"playPreviousVideo");
        Method mPrev = class_getInstanceMethod(flowCls, prevSel);
        if (mPrev && method_getNumberOfArguments(mPrev) == 2) {
            gOrigFlowPlayPrev = (RSFlowBoolFn)method_getImplementation(mPrev);
            method_setImplementation(mPrev, imp_implementationWithBlock(^BOOL(id _self) {
                gWatchFlowController = _self;
                if (gIsRawShuffleJumping) return gOrigFlowPlayPrev(_self, prevSel);
                [settings recordHookHit:@"YTWatchFlowController.playPreviousVideo"];
                if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_prev()) return YES;
                return gOrigFlowPlayPrev(_self, prevSel);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController playPreviousVideo]"];
        }

        SEL autoSel = NSSelectorFromString(@"playAutoplay");
        Method mAuto = class_getInstanceMethod(flowCls, autoSel);
        if (mAuto && method_getNumberOfArguments(mAuto) == 2) {
            gOrigFlowPlayAutoplay = (RSFlowVoidFn)method_getImplementation(mAuto);
            method_setImplementation(mAuto, imp_implementationWithBlock(^(id _self) {
                gWatchFlowController = _self;
                if (gIsRawShuffleJumping) { gOrigFlowPlayAutoplay(_self, autoSel); return; }
                [settings recordHookHit:@"YTWatchFlowController.playAutoplay"];
                if (settings.enabled && gFullVideoIDs.count > 1 && rs_yt_jump_random_next()) return;
                gOrigFlowPlayAutoplay(_self, autoSel);
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController playAutoplay]"];
        }

        // Fires right when the new track's player loads -> force 0:00 if YouTube carried over old timestamp!
        SEL didLoadSel = NSSelectorFromString(@"playbackControllerDidLoadPlayerWithPlaybackData:");
        Method mDidLoad = class_getInstanceMethod(flowCls, didLoadSel);
        if (mDidLoad && method_getNumberOfArguments(mDidLoad) == 3) {
            IMP origImp = method_getImplementation(mDidLoad);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mDidLoad, imp_implementationWithBlock(^(id _self, id pbData) {
                gWatchFlowController = _self;
                origFn(_self, didLoadSel, pbData);
                [settings recordHookHit:@"YTWatchFlowController.didLoadPlayer"];
                if (gNeedsSeekZeroAfterJump && (CFAbsoluteTimeGetCurrent() - gLastJumpTimestamp) < 5.0) {
                    gNeedsSeekZeroAfterJump = NO;
                    dispatch_async(dispatch_get_main_queue(), ^{
                        rs_yt_seek_player_to_zero(nil, @"didLoadPlayer");
                    });
                }
            }));
            [settings logHook:@"Hooked -[YTWatchFlowController playbackControllerDidLoadPlayerWithPlaybackData:] (0:00 start)"];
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
    // 2. YTWatchTransition: force continuePlayback=NO & forcePlayerReload=YES during RawShuffle jumps
    // -------------------------------------------------------------------------
    Class wtCls = NSClassFromString(@"YTWatchTransition");
    if (wtCls) {
        SEL s4 = NSSelectorFromString(@"initWithNavEndpoint:watchEndpointSource:forcePlayerReload:continuePlayback:");
        Method m4 = class_getInstanceMethod(wtCls, s4);
        if (m4 && method_getNumberOfArguments(m4) == 6) {
            IMP origImp = method_getImplementation(m4);
            typedef id (*OrigFn)(id, SEL, id, int, BOOL, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(m4, imp_implementationWithBlock(^id(id _self, id ep, int src, BOOL forceReload, BOOL contPlay) {
                if (gIsRawShuffleJumping) {
                    forceReload = YES;
                    contPlay = NO;
                    [settings recordHookHit:@"YTWatchTransition.forceFreshStart"];
                }
                return origFn(_self, s4, ep, src, forceReload, contPlay);
            }));
            [settings logHook:@"Hooked -[YTWatchTransition initWithNavEndpoint:watchEndpointSource:forcePlayerReload:continuePlayback:]"];
        }

        SEL s3 = NSSelectorFromString(@"initWithNavEndpoint:watchEndpointSource:continuePlayback:");
        Method m3 = class_getInstanceMethod(wtCls, s3);
        if (m3 && method_getNumberOfArguments(m3) == 5) {
            IMP origImp = method_getImplementation(m3);
            typedef id (*OrigFn)(id, SEL, id, int, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(m3, imp_implementationWithBlock(^id(id _self, id ep, int src, BOOL contPlay) {
                if (gIsRawShuffleJumping) {
                    contPlay = NO;
                    [settings recordHookHit:@"YTWatchTransition.forceFreshStart3"];
                }
                return origFn(_self, s3, ep, src, contPlay);
            }));
            [settings logHook:@"Hooked -[YTWatchTransition initWithNavEndpoint:watchEndpointSource:continuePlayback:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 3. YTPlayerViewController & YTWatchController capture (for exact 0:00 seek)
    // -------------------------------------------------------------------------
    Class playerVCCls = NSClassFromString(@"YTPlayerViewController");
    if (playerVCCls) {
        SEL hasNextSel = NSSelectorFromString(@"setHasNextVideo:");
        Method mHN = class_getInstanceMethod(playerVCCls, hasNextSel);
        if (mHN && method_getNumberOfArguments(mHN) == 3) {
            IMP origImp = method_getImplementation(mHN);
            typedef void (*OrigFn)(id, SEL, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mHN, imp_implementationWithBlock(^(id _self, BOOL hasNext) {
                if (gPlayerViewController != _self) {
                    gPlayerViewController = _self;
                    [settings recordHookHit:@"YTPlayerViewController.captured"];
                }
                origFn(_self, hasNextSel, hasNext);
            }));
            [settings logHook:@"Hooked -[YTPlayerViewController setHasNextVideo:] (player capture)"];
        }
    }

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
    // 4. Native Playlist Header Counter Sync (Replaces YouTube's sliding-window "201/2472" with real "#X/N"!)
    // -------------------------------------------------------------------------
    Class panelViewCls = NSClassFromString(@"YTPlaylistPanelView");
    if (panelViewCls) {
        // setTitle:author:currentIndex:videoCount:videoCountHidden:infiniteList: [v56@0:8@16@24Q32Q40B48B52]
        SEL setHeaderSel = NSSelectorFromString(@"setTitle:author:currentIndex:videoCount:videoCountHidden:infiniteList:");
        Method mHdr = class_getInstanceMethod(panelViewCls, setHeaderSel);
        if (mHdr && method_getNumberOfArguments(mHdr) == 8) {
            IMP origImp = method_getImplementation(mHdr);
            typedef void (*OrigFn)(id, SEL, id, id, NSUInteger, NSUInteger, BOOL, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mHdr, imp_implementationWithBlock(^(id _self, id title, id author, NSUInteger curIdx, NSUInteger vidCount, BOOL hidden, BOOL inf) {
                gPlaylistPanelView = _self;
                [settings recordHookHit:@"YTPlaylistPanelView.setTitleHeader"];
                if (settings.enabled && gCurrentVideoPos >= 0 && gFullVideoIDs.count > 0) {
                    NSUInteger realTotal = gFullVideoIDs.count;
                    NSUInteger realIdx = (NSUInteger)gCurrentVideoPos; // 0-based (YouTube adds +1 for display)
                    curIdx = realIdx;
                    vidCount = realTotal;
                }
                origFn(_self, setHeaderSel, title, author, curIdx, vidCount, hidden, inf);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelView setTitle:author:currentIndex:videoCount:...] (real #X/N header)"];
        }

        // setCurrentIndex: [v24@0:8Q16]
        SEL setCurSel = NSSelectorFromString(@"setCurrentIndex:");
        Method mCur = class_getInstanceMethod(panelViewCls, setCurSel);
        if (mCur && method_getNumberOfArguments(mCur) == 3) {
            IMP origImp = method_getImplementation(mCur);
            typedef void (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mCur, imp_implementationWithBlock(^(id _self, NSUInteger curIdx) {
                gPlaylistPanelView = _self;
                [settings recordHookHit:@"YTPlaylistPanelView.setCurrentIndex"];
                if (settings.enabled && gCurrentVideoPos >= 0 && gFullVideoIDs.count > 0) {
                    curIdx = (NSUInteger)gCurrentVideoPos;
                }
                origFn(_self, setCurSel, curIdx);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelView setCurrentIndex:]"];
        }
    }

    // YTPlaylistPanelSectionController setVideoCountText:... [v84@0:8@16B24B28B32B36B40B44B48B52B56q60@68B76B80]
    Class panelSecCls = NSClassFromString(@"YTPlaylistPanelSectionController");
    if (panelSecCls) {
        SEL setVCSel = NSSelectorFromString(@"setVideoCountText:videoCountHidden:shuffleEnabled:shuffleSelected:loopEnabled:loopSelected:saveEnabled:shareEnabled:saveSelected:actionEnabled:loopMode:playlistPanelRenderer:useRendererSaveIcons:headerHidden:");
        Method mVC = class_getInstanceMethod(panelSecCls, setVCSel);
        if (mVC && method_getNumberOfArguments(mVC) == 16) {
            IMP origImp = method_getImplementation(mVC);
            typedef void (*OrigFn)(id, SEL, id, BOOL, BOOL, BOOL, BOOL, BOOL, BOOL, BOOL, BOOL, BOOL, NSInteger, id, BOOL, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mVC, imp_implementationWithBlock(^(id _self, id vcText, BOOL b1, BOOL b2, BOOL b3, BOOL b4, BOOL b5, BOOL b6, BOOL b7, BOOL b8, BOOL b9, NSInteger loopMode, id panelR, BOOL b10, BOOL b11) {
                [settings recordHookHit:@"YTPlaylistPanelSectionController.setVideoCountText"];
                if (settings.enabled && gCurrentVideoPos >= 0 && gFullVideoIDs.count > 0 && vcText) {
                    if ([vcText isKindOfClass:[NSString class]]) {
                        vcText = rs_yt_format_real_count_text((NSString *)vcText);
                    } else if ([vcText isKindOfClass:[NSAttributedString class]]) {
                        NSAttributedString *as = (NSAttributedString *)vcText;
                        NSString *rep = rs_yt_format_real_count_text(as.string);
                        NSDictionary *attrs = as.length > 0 ? [as attributesAtIndex:0 effectiveRange:NULL] : @{};
                        vcText = [[NSAttributedString alloc] initWithString:rep attributes:attrs];
                    }
                }
                origFn(_self, setVCSel, vcText, b1, b2, b3, b4, b5, b6, b7, b8, b9, loopMode, panelR, b10, b11);
                rs_yt_schedule_header_sync();
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelSectionController setVideoCountText:...] (real #X/N header)"];
        }
    }

    // YTPlaylistPanelController playlistTitleAndCurrentIndex [@16@0:8]
    Class panelCtrlCls = NSClassFromString(@"YTPlaylistPanelController");
    if (panelCtrlCls) {
        for (NSString *gName in @[@"playlistTitleAndCurrentIndex", @"playlistTitleAndCurrentIndexAccessibilityLabel"]) {
            SEL gSel = NSSelectorFromString(gName);
            Method mG = class_getInstanceMethod(panelCtrlCls, gSel);
            if (mG && method_getNumberOfArguments(mG) == 2) {
                const char *enc = method_getTypeEncoding(mG);
                if (enc && enc[0] == '@') {
                    IMP origImp = method_getImplementation(mG);
                    typedef id (*OrigFn)(id, SEL);
                    OrigFn origFn = (OrigFn)origImp;
                    method_setImplementation(mG, imp_implementationWithBlock(^id(id _self) {
                        id res = origFn(_self, gSel);
                        if (settings.enabled && gCurrentVideoPos >= 0 && gFullVideoIDs.count > 0 && [res isKindOfClass:[NSString class]]) {
                            [settings recordHookHit:@"YTPlaylistPanelController.titleAndIndex"];
                            return rs_yt_format_real_count_text((NSString *)res);
                        }
                        return res;
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[YTPlaylistPanelController %@]", gName]];
                }
            }
        }
    }


    // Hook YTEngagementPanelTitleHeaderView / YTPlaylistPanelHeaderView contextual info setters directly
    unsigned int hdrClassCount = 0;
    Class *hdrClasses = objc_copyClassList(&hdrClassCount);
    if (hdrClasses) {
        NSArray<NSString *> *hdrSels = @[@"setContextualInfo:", @"setSubtitle:", @"setVideoCountText:"];
        for (unsigned int i = 0; i < hdrClassCount; i++) {
            Class cls = hdrClasses[i];
            const char *cname = class_getName(cls);
            if (!cname) continue;
            NSString *cn = [NSString stringWithUTF8String:cname];
            if (!([cn hasPrefix:@"YT"] &&
                  ([cn rangeOfString:@"EngagementPanel" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                   [cn rangeOfString:@"PlaylistPanel" options:NSCaseInsensitiveSearch].location != NSNotFound) &&
                  [cn rangeOfString:@"Header" options:NSCaseInsensitiveSearch].location != NSNotFound)) {
                continue;
            }
            for (NSString *selName in hdrSels) {
                SEL sel = NSSelectorFromString(selName);
                Method mm = class_getInstanceMethod(cls, sel);
                if (!mm || method_getNumberOfArguments(mm) != 3) continue;
                const char *enc = method_getTypeEncoding(mm);
                if (!enc || enc[0] != 'v') continue;
                char a2[16] = {0};
                method_getArgumentType(mm, 2, a2, sizeof(a2));
                if (a2[0] != '@') continue;

                IMP origImp = method_getImplementation(mm);
                typedef void (*OrigFn)(id, SEL, id);
                OrigFn origFn = (OrigFn)origImp;
                NSString *hitTag = [NSString stringWithFormat:@"HeaderHook.%@.%@", cn, selName];
                method_setImplementation(mm, imp_implementationWithBlock(^(id _self, id val) {
                    if (settings.enabled && gCurrentVideoPos >= 0 && gFullVideoIDs.count > 0 && val) {
                        if ([val isKindOfClass:[NSString class]]) {
                            NSString *rep = rs_yt_replace_ratio_if_playlist_counter((NSString *)val, gFullVideoIDs.count, gCurrentVideoPos);
                            if (rep) {
                                val = rep;
                                [settings recordHookHit:hitTag];
                            }
                        } else if ([val isKindOfClass:[NSAttributedString class]]) {
                            NSAttributedString *as = (NSAttributedString *)val;
                            NSString *rep = rs_yt_replace_ratio_if_playlist_counter(as.string, gFullVideoIDs.count, gCurrentVideoPos);
                            if (rep) {
                                NSDictionary *attrs = as.length > 0 ? [as attributesAtIndex:0 effectiveRange:NULL] : @{};
                                val = [[NSAttributedString alloc] initWithString:rep attributes:attrs];
                                [settings recordHookHit:hitTag];
                            }
                        }
                    }
                    origFn(_self, sel, val);
                }));
                [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", cn, selName]];
            }
        }
        free(hdrClasses);
    }

    // -------------------------------------------------------------------------
    // 5. YTQueueController, YTPlaylistPanelActionCoordinator & YTQueueShuffleController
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
                rs_yt_schedule_header_sync();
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
    [out appendFormat:@"=== RawShuffleYT v%s (Playlist Search + 0:00 Start + Header Sync) Diagnostics ===\n", RS_VERSION];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | Random Jumps: %lu\n",
     s.enabled ? @"YES" : @"NO", s.reduceRepeats ? @"YES" : @"NO", (unsigned long)s.shuffleCount];
    [out appendFormat:@"Full Playlist: %lu | Panel Window: %lu | Pos: #%ld | History: %lu\n",
     (unsigned long)gFullVideoIDs.count,
     (unsigned long)gPanelVideoIDs.count,
     (long)(gCurrentVideoPos + 1),
     (unsigned long)gHistoryStack.count];
    [out appendFormat:@"Controllers: Flow=%@ WatchCtrl=%@ PlayerVC=%@ PanelView=%@ | Auth: Bearer=%@ Key=%@\n\n",
     gWatchFlowController ? @"OK" : @"nil",
     gWatchController ? @"OK" : @"nil",
     gPlayerViewController ? @"OK" : @"nil",
     gPlaylistPanelView ? @"OK" : @"nil",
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
            hud.tracksProvider = ^NSArray<RawShuffleSearchTrack *> *{
                NSMutableArray<RawShuffleSearchTrack *> *list = [NSMutableArray array];
                @synchronized(gStateLock) {
                    for (NSUInteger i = 0; i < gFullVideoIDs.count; i++) {
                        NSString *vid = gFullVideoIDs[i];
                        NSDictionary<NSString *, NSString *> *meta = gTrackMetaByVid[vid];
                        RawShuffleSearchTrack *tr = [[RawShuffleSearchTrack alloc] init];
                        tr.index = (NSInteger)i;
                        tr.identifier = vid;
                        tr.title = meta[@"title"].length > 0 ? meta[@"title"] : vid;
                        tr.subtitle = meta[@"artist"] ?: @"";
                        tr.durationText = meta[@"duration"] ?: @"";
                        [list addObject:tr];
                    }
                }
                return [list copy];
            };
            hud.currentTrackIdProvider = ^NSString * _Nullable {
                @synchronized(gStateLock) {
                    if (gCurrentVideoPos >= 0 && (NSUInteger)gCurrentVideoPos < gFullVideoIDs.count) {
                        return gFullVideoIDs[(NSUInteger)gCurrentVideoPos];
                    }
                }
                return nil;
            };
            hud.onSelectTrack = ^BOOL(RawShuffleSearchTrack *track) {
                if (!track) return NO;
                return rs_yt_jump_to_video_pos(track.index, YES);
            };
            hud.onRefreshTracks = ^{
                NSString *pid = nil;
                @synchronized(gStateLock) {
                    pid = [gCurrentPlaylistID copy];
                    gFullIndexedPlaylistID = nil;
                }
                if (pid.length > 0) {
                    rs_yt_start_full_playlist_index(pid);
                }
            };
            [hud installWithAppTag:@"YouTube" diagnosticsBuilder:^NSString *{
                return rs_build_youtube_diagnostics();
            }];
            [NSTimer scheduledTimerWithTimeInterval:0.8 repeats:YES block:^(__unused NSTimer *t) {
                rs_yt_sync_visible_playlist_header_labels(NO);
            }];
        });
    }
}
