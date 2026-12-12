// RawShuffleYT.m — Order-Preserving True CSPRNG Random-Jump Tweak for YouTube iOS (v21.45.4 / YouMod / LiveContainer)
// Keeps your playlist in its EXACT original order (1..N) and jumps to unbiased random positions — matching desktop & mobile RawShuffle.
// Zero CydiaSubstrate dependency — links only Foundation, UIKit, CoreGraphics, QuartzCore, Security, MediaPlayer.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "../Shared/RawShuffleCore.h"
#import "../Shared/RawShuffleHUD.h"
#import "../Shared/RawShuffleSwizzle.h"

// Weak references to live YouTube controllers (never retain to avoid leaks)
static __weak id gQueueController = nil;
static __weak id gSectionController = nil;
static __weak id gCollectionVC = nil;

// Read-only mirror of the untouched ordered playlist
static NSString *gCurrentPlaylistID = nil;
static NSMutableArray<NSNumber *> *gOrderedVideoSlots = nil;   // Entry slot index in contentsArray
static NSMutableArray<NSString *> *gOrderedVideoIDs = nil;     // Matching videoID per video entry
static NSInteger gCurrentVideoPos = -1;                        // Current position in gOrderedVideoIDs (0..N-1)

// Shuffle + manual-pick history stack (stores positions in gOrderedVideoIDs)
static NSMutableArray<NSNumber *> *gHistoryStack = nil;
static NSInteger gHistoryPointer = -1;

// Re-entrancy & debounce guards
static BOOL gIsRawShuffleJumping = NO;
static CFAbsoluteTime gLastJumpTimestamp = 0;
static NSMutableArray<NSString *> *gPanelNotes = nil;

static void rs_yt_init_globals(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        gOrderedVideoSlots = [NSMutableArray array];
        gOrderedVideoIDs = [NSMutableArray array];
        gHistoryStack = [NSMutableArray array];
        gPanelNotes = [NSMutableArray array];
    });
}

static void rs_yt_note(NSString *note) {
    if (!note.length) return;
    rs_yt_init_globals();
    @synchronized(gPanelNotes) {
        if (gPanelNotes.count < 30 && ![gPanelNotes containsObject:note]) {
            [gPanelNotes addObject:note];
        }
    }
}

// Strict ABI-checked object getter (only calls if returns '@' and 0 extra args)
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

static id _Nullable rs_yt_unwrap_video_renderer(id _Nullable entry) {
    if (!entry) return nil;
    if (rs_safe_obj_getter(entry, @"videoId") || rs_safe_obj_getter(entry, @"videoID")) {
        return entry;
    }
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
    id qv = rs_safe_obj_getter(entry, @"playlistPanelVideoRenderer");
    if (qv) return qv;
    return nil;
}

static NSString *rs_yt_video_id_from_entry(id entry) {
    id v = rs_yt_unwrap_video_renderer(entry) ?: entry;
    id vid = rs_safe_obj_getter(v, @"videoID") ?: rs_safe_obj_getter(v, @"videoId");
    return vid ? [vid description] : @"";
}

static BOOL rs_yt_entry_is_selected(id entry) {
    id v = rs_yt_unwrap_video_renderer(entry);
    if (!v) return NO;
    if (rs_safe_bool_getter(v, @"selected", NO)) return YES;
    if (rs_safe_bool_getter(v, @"isSelected", NO)) return YES;
    return NO;
}

static void rs_yt_record_history_pos(NSInteger videoPos) {
    rs_yt_init_globals();
    if (videoPos < 0 || (NSUInteger)videoPos >= gOrderedVideoIDs.count) return;
    if (gHistoryPointer >= 0 && (NSUInteger)gHistoryPointer < gHistoryStack.count &&
        gHistoryStack[(NSUInteger)gHistoryPointer].integerValue == videoPos) {
        return;
    }
    if (gHistoryPointer >= 0 && (NSUInteger)gHistoryPointer + 1 < gHistoryStack.count) {
        [gHistoryStack removeObjectsInRange:NSMakeRange((NSUInteger)gHistoryPointer + 1,
                                                        gHistoryStack.count - (NSUInteger)gHistoryPointer - 1)];
    }
    [gHistoryStack addObject:@(videoPos)];
    if (gHistoryStack.count > 400) {
        [gHistoryStack removeObjectAtIndex:0];
    }
    gHistoryPointer = (NSInteger)gHistoryStack.count - 1;

    NSString *vid = gOrderedVideoIDs[(NSUInteger)videoPos];
    if (vid.length > 0) {
        [[RawShuffleSettings shared] recordPlayForKey:vid];
    }
}

static void rs_yt_refresh_hud_badge(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[RawShuffleHUD shared] refreshAppearance];
    });
}

// READ-ONLY panel observer: indexes the playlist in its exact original order without mutating anything!
static void rs_yt_observe_playlist_panel(id _Nullable panelObj, NSString *sourceTag) {
    if (!panelObj) return;
    rs_yt_init_globals();

    id renderer = panelObj;
    NSArray<NSString *> *arrayProps = @[@"contentsArray", @"contents", @"itemsArray", @"items", @"queueItems"];
    NSString *matchedProp = nil;
    id arrObj = nil;

    for (NSString *p in arrayProps) {
        id candidate = rs_safe_obj_getter(renderer, p);
        if ([candidate isKindOfClass:[NSArray class]]) {
            matchedProp = p;
            arrObj = candidate;
            break;
        }
    }

    if (!arrObj) {
        for (NSString *wrapProp in @[@"playlistPanelRenderer", @"panelRenderer", @"renderer", @"playlistPanel"]) {
            id inner = rs_safe_obj_getter(panelObj, wrapProp);
            if (!inner) continue;
            for (NSString *p in arrayProps) {
                id candidate = rs_safe_obj_getter(inner, p);
                if ([candidate isKindOfClass:[NSArray class]]) {
                    renderer = inner;
                    matchedProp = p;
                    arrObj = candidate;
                    break;
                }
            }
            if (arrObj) break;
        }
    }

    if (!arrObj) {
        // Log selectors once so diagnostics reveals any unexpected wrapper
        Class cls = object_getClass(panelObj);
        unsigned int mCount = 0;
        Method *methods = class_copyMethodList(cls, &mCount);
        NSMutableArray<NSString *> *names = [NSMutableArray array];
        for (unsigned int i = 0; i < mCount && names.count < 14; i++) {
            const char *sn = sel_getName(method_getName(methods[i]));
            if (!sn) continue;
            NSString *s = [NSString stringWithUTF8String:sn];
            if ([s rangeOfString:@"content" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [s rangeOfString:@"panel" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [s rangeOfString:@"item" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [s rangeOfString:@"video" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [s rangeOfString:@"playlist" options:NSCaseInsensitiveSearch].location != NSNotFound) {
                [names addObject:s];
            }
        }
        if (methods) free(methods);
        rs_yt_note([NSString stringWithFormat:@"%@ => %@ (no array; sels: %@)",
                    sourceTag, NSStringFromClass(cls), [names componentsJoinedByString:@", "]]);
        return;
    }

    NSString *pid = [rs_safe_obj_getter(renderer, @"playlistId") description]
                 ?: [rs_safe_obj_getter(renderer, @"playlistID") description]
                 ?: @"";

    NSArray *entries = (NSArray *)arrObj;
    NSMutableArray<NSNumber *> *slots = [NSMutableArray arrayWithCapacity:entries.count];
    NSMutableArray<NSString *> *vids = [NSMutableArray arrayWithCapacity:entries.count];
    NSInteger selectedPos = -1;

    for (NSUInteger i = 0; i < entries.count; i++) {
        id entry = entries[i];
        if (rs_yt_unwrap_video_renderer(entry) != nil) {
            NSInteger pos = (NSInteger)vids.count;
            [slots addObject:@(i)];
            [vids addObject:rs_yt_video_id_from_entry(entry)];
            if (selectedPos < 0 && rs_yt_entry_is_selected(entry)) {
                selectedPos = pos;
            }
        }
    }

    if (selectedPos < 0) {
        NSInteger curIdx = rs_safe_int_getter(renderer, @"currentIndex", -1);
        if (curIdx >= 0) {
            NSUInteger found = [slots indexOfObject:@(curIdx)];
            if (found != NSNotFound) selectedPos = (NSInteger)found;
        }
    }

    if (vids.count == 0) return;

    BOOL playlistChanged = (pid.length > 0 && gCurrentPlaylistID.length > 0 && ![pid isEqualToString:gCurrentPlaylistID]);
    if (playlistChanged) {
        [gHistoryStack removeAllObjects];
        gHistoryPointer = -1;
    }
    if (pid.length > 0) {
        gCurrentPlaylistID = [pid copy];
    }

    [gOrderedVideoSlots setArray:slots];
    [gOrderedVideoIDs setArray:vids];
    if (selectedPos >= 0) {
        gCurrentVideoPos = selectedPos;
        if (!gIsRawShuffleJumping) {
            rs_yt_record_history_pos(selectedPos);
        }
    }

    rs_yt_note([NSString stringWithFormat:@"%@ => INDEXED %@.%@ (%lu videos, pos=%ld, order preserved)",
                sourceTag, NSStringFromClass(object_getClass(renderer)), matchedProp,
                (unsigned long)vids.count, (long)(gCurrentVideoPos + 1)]);
    rs_yt_refresh_hud_badge();
}

// Pick an unbiased Hardware CSPRNG random video position in [0, count) != currentPos
static NSInteger rs_yt_pick_random_video_pos(NSUInteger totalCount, NSInteger excludePos) {
    if (totalCount <= 1) return 0;
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    NSMutableArray<NSNumber *> *candidates = [NSMutableArray arrayWithCapacity:totalCount];
    for (NSUInteger i = 0; i < totalCount; i++) {
        if ((NSInteger)i == excludePos) continue;
        [candidates addObject:@(i)];
    }
    if (candidates.count == 0) return 0;

    if (settings.reduceRepeats && settings.sessionPlayCounts.count > 0 && gOrderedVideoIDs.count == totalCount) {
        double totalWeight = 0.0;
        NSUInteger n = candidates.count;
        double *weights = (double *)calloc(n, sizeof(double));
        if (weights) {
            for (NSUInteger i = 0; i < n; i++) {
                NSUInteger pos = candidates[i].unsignedIntegerValue;
                NSString *vid = gOrderedVideoIDs[pos];
                NSInteger plays = settings.sessionPlayCounts[vid].integerValue;
                double w = pow(0.25, (double)MAX(0, plays));
                weights[i] = w;
                totalWeight += w;
            }
            double threshold = rs_random_double() * totalWeight;
            NSUInteger chosen = n - 1;
            for (NSUInteger i = 0; i < n; i++) {
                threshold -= weights[i];
                if (threshold <= 0.0) {
                    chosen = i;
                    break;
                }
            }
            free(weights);
            return candidates[chosen].integerValue;
        }
    }

    NSUInteger pick = rs_random_uint(candidates.count);
    return candidates[pick].integerValue;
}

static NSUInteger rs_yt_effective_video_count(void) {
    rs_yt_init_globals();
    if (gOrderedVideoSlots.count > 0) return gOrderedVideoSlots.count;
    id qc = gQueueController;
    if (qc) {
        NSInteger cnt = rs_safe_int_getter(qc, @"queueCount", 0);
        if (cnt > 0) return (NSUInteger)cnt;
    }
    return 0;
}

static NSUInteger rs_yt_slot_for_video_pos(NSInteger videoPos) {
    if (videoPos >= 0 && (NSUInteger)videoPos < gOrderedVideoSlots.count) {
        return gOrderedVideoSlots[(NSUInteger)videoPos].unsignedIntegerValue;
    }
    return (NSUInteger)MAX(0, videoPos);
}

// Jump directly to a specific position in the untouched playlist (without reordering anything!)
static BOOL rs_yt_jump_to_video_pos(NSInteger targetPos, BOOL pushHistory) {
    NSUInteger total = rs_yt_effective_video_count();
    if (total <= 1 || targetPos < 0 || (NSUInteger)targetPos >= total) return NO;

    CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
    if (now - gLastJumpTimestamp < 0.35) return YES; // Debounce rapid double-fires
    gLastJumpTimestamp = now;

    NSUInteger targetSlot = rs_yt_slot_for_video_pos(targetPos);
    id secCtrl = gSectionController;
    id colVC = gCollectionVC;

    if (!secCtrl && !colVC) {
        rs_yt_note(@"Jump skipped: no live YTPlaylistPanelSectionController / CollectionVC captured yet");
        return NO;
    }

    if (pushHistory) {
        rs_yt_record_history_pos(targetPos);
    }
    gCurrentVideoPos = targetPos;
    [RawShuffleSettings shared].shuffleCount++;

    dispatch_block_t doJump = ^{
        gIsRawShuffleJumping = YES;
        BOOL jumped = NO;

        // Primary: -[YTPlaylistPanelSectionController didSelectEntryAtIndex:] [v24@0:8Q16]
        if (secCtrl) {
            SEL sel = NSSelectorFromString(@"didSelectEntryAtIndex:");
            Method m = class_getInstanceMethod(object_getClass(secCtrl), sel);
            if (m && method_getNumberOfArguments(m) == 3) {
                ((void (*)(id, SEL, NSUInteger))objc_msgSend)(secCtrl, sel, targetSlot);
                [[RawShuffleSettings shared] recordHookHit:@"Jump.sectionController.didSelectEntryAtIndex"];
                jumped = YES;
            }
        }

        // Secondary fallback: -[YTPlaylistPanelCollectionViewController collectionView:didSelectItemAtIndexPath:]
        if (!jumped && colVC) {
            SEL sel = NSSelectorFromString(@"collectionView:didSelectItemAtIndexPath:");
            Method m = class_getInstanceMethod(object_getClass(colVC), sel);
            if (m && method_getNumberOfArguments(m) == 4) {
                id cv = rs_safe_obj_getter(colVC, @"collectionView");
                if (cv) {
                    NSIndexPath *ip = [NSIndexPath indexPathForItem:(NSInteger)targetSlot inSection:0];
                    ((void (*)(id, SEL, id, id))objc_msgSend)(colVC, sel, cv, ip);
                    [[RawShuffleSettings shared] recordHookHit:@"Jump.collectionVC.didSelectItemAtIndexPath"];
                    jumped = YES;
                }
            }
        }

        gIsRawShuffleJumping = NO;
        [[RawShuffleHUD shared] refreshAppearance];
    };

    if ([NSThread isMainThread]) {
        doJump();
    } else {
        dispatch_async(dispatch_get_main_queue(), doJump);
    }
    return YES;
}

static BOOL rs_yt_jump_random_next(void) {
    rs_yt_init_globals();
    NSUInteger total = rs_yt_effective_video_count();
    if (total <= 1) return NO;

    // Step forward in history if user previously stepped backward
    if (gHistoryPointer >= 0 && (NSUInteger)gHistoryPointer + 1 < gHistoryStack.count) {
        gHistoryPointer++;
        NSInteger forwardPos = gHistoryStack[(NSUInteger)gHistoryPointer].integerValue;
        return rs_yt_jump_to_video_pos(forwardPos, NO);
    }

    NSInteger nextPos = rs_yt_pick_random_video_pos(total, gCurrentVideoPos);
    return rs_yt_jump_to_video_pos(nextPos, YES);
}

static BOOL rs_yt_jump_prev(void) {
    rs_yt_init_globals();
    if (gHistoryPointer > 0 && (NSUInteger)(gHistoryPointer - 1) < gHistoryStack.count) {
        gHistoryPointer--;
        NSInteger prevPos = gHistoryStack[(NSUInteger)gHistoryPointer].integerValue;
        return rs_yt_jump_to_video_pos(prevPos, NO);
    }
    return NO;
}

static void rs_install_youtube_hooks(void) {
    rs_yt_init_globals();
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    Class queueCtrlCls = NSClassFromString(@"YTQueueController");
    Class shuffleCtrlCls = NSClassFromString(@"YTQueueShuffleController");
    Class secCtrlCls = NSClassFromString(@"YTPlaylistPanelSectionController");
    Class colVCCls = NSClassFromString(@"YTPlaylistPanelCollectionViewController");
    Class panelCoordCls = NSClassFromString(@"YTPlaylistPanelActionCoordinator");

    // -------------------------------------------------------------------------
    // 1. YTQueueController:
    //    - loadPlaylistPanel: READ-ONLY index capture (never reorders contentsArray!)
    //    - autoplayTransitionForIndex: redirect sequential autoplay index -> CSPRNG random index
    // -------------------------------------------------------------------------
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
            [settings logHook:@"Hooked -[YTQueueController loadPlaylistPanel:] (read-only index, preserves order)"];
        }

        SEL autoTrSel = NSSelectorFromString(@"autoplayTransitionForIndex:");
        Method mAT = class_getInstanceMethod(queueCtrlCls, autoTrSel);
        if (mAT && method_getNumberOfArguments(mAT) == 3) {
            IMP origImp = method_getImplementation(mAT);
            typedef id (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mAT, imp_implementationWithBlock(^id(id _self, NSUInteger idx) {
                gQueueController = _self;
                [settings recordHookHit:@"YTQueueController.autoplayTransitionForIndex"];
                NSUInteger total = rs_yt_effective_video_count();
                if (settings.enabled && total > 1) {
                    NSInteger randPos = rs_yt_pick_random_video_pos(total, gCurrentVideoPos);
                    NSUInteger randSlot = rs_yt_slot_for_video_pos(randPos);
                    gCurrentVideoPos = randPos;
                    rs_yt_record_history_pos(randPos);
                    settings.shuffleCount++;
                    [settings recordHookHit:@"YTQueueController.autoplayTransitionForIndex.random"];
                    rs_yt_refresh_hud_badge();
                    return origFn(_self, autoTrSel, randSlot);
                }
                return origFn(_self, autoTrSel, idx);
            }));
            [settings logHook:@"Hooked -[YTQueueController autoplayTransitionForIndex:] (random-index jump)"];
        }
    }

    // -------------------------------------------------------------------------
    // 2. YTPlaylistPanelSectionController:
    //    Capture live section controller so we can jump straight to any index without reordering,
    //    and capture manual song taps into RawShuffle's Prev/Next history!
    // -------------------------------------------------------------------------
    if (secCtrlCls) {
        SEL didSel = NSSelectorFromString(@"didSelectEntryAtIndex:");
        Method mDid = class_getInstanceMethod(secCtrlCls, didSel);
        if (mDid && method_getNumberOfArguments(mDid) == 3) {
            IMP origImp = method_getImplementation(mDid);
            typedef void (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mDid, imp_implementationWithBlock(^(id _self, NSUInteger idx) {
                gSectionController = _self;
                [settings recordHookHit:@"YTPlaylistPanelSectionController.didSelectEntryAtIndex"];
                if (!gIsRawShuffleJumping) {
                    NSUInteger foundPos = [gOrderedVideoSlots indexOfObject:@(idx)];
                    NSInteger pos = (foundPos != NSNotFound) ? (NSInteger)foundPos : (NSInteger)idx;
                    gCurrentVideoPos = pos;
                    rs_yt_record_history_pos(pos);
                    rs_yt_refresh_hud_badge();
                }
                origFn(_self, didSel, idx);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelSectionController didSelectEntryAtIndex:]"];
        }

        // Also capture gSectionController immediately when cells render (even before any manual tap)
        SEL updSel = NSSelectorFromString(@"updateCell:forIndex:");
        Method mUpd = class_getInstanceMethod(secCtrlCls, updSel);
        if (mUpd && method_getNumberOfArguments(mUpd) == 4) {
            IMP origImp = method_getImplementation(mUpd);
            typedef void (*OrigFn)(id, SEL, id, NSInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mUpd, imp_implementationWithBlock(^(id _self, id cell, NSInteger idx) {
                if (gSectionController != _self) {
                    gSectionController = _self;
                    [settings recordHookHit:@"YTPlaylistPanelSectionController.captured"];
                }
                origFn(_self, updSel, cell, idx);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelSectionController updateCell:forIndex:] (controller capture)"];
        }
    }

    // -------------------------------------------------------------------------
    // 3. YTPlaylistPanelCollectionViewController:
    //    Capture live VC & keep current playlist position synced
    // -------------------------------------------------------------------------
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
                NSUInteger foundPos = [gOrderedVideoSlots indexOfObject:@(idx)];
                if (foundPos != NSNotFound) {
                    gCurrentVideoPos = (NSInteger)foundPos;
                    if (!gIsRawShuffleJumping) rs_yt_record_history_pos(gCurrentVideoPos);
                    rs_yt_refresh_hud_badge();
                }
                origFn(_self, setSel, idx);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelCollectionViewController setSelectedIndex:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 4. YTPlaylistPanelActionCoordinator:
    //    - setPlaylistPanelRenderer: read-only mirror
    //    - didTapShuffleButtonFromView: when RawShuffle is ON, jump to a random video
    //      WITHOUT scrambling the playlist order!
    // -------------------------------------------------------------------------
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
                if (settings.enabled && rs_yt_effective_video_count() > 1) {
                    if (rs_yt_jump_random_next()) {
                        // Intercepted cleanly: jumped to random song without scrambling playlist order!
                        return;
                    }
                }
                origFn(_self, tapShufSel, view);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelActionCoordinator didTapShuffleButtonFromView:] (random jump, no scramble)"];
        }
    }

    // -------------------------------------------------------------------------
    // 5. YTQueueShuffleController: prevent server-side scramble when RawShuffle is ON
    // -------------------------------------------------------------------------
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
                    [settings recordHookHit:@"YTQueueShuffleController.shouldServerShuffle"];
                    if (settings.enabled) return NO;
                    return origFn(_self, srvSel);
                }));
                [settings logHook:@"Hooked -[YTQueueShuffleController shouldServerShuffle] (blocks server scramble)"];
            }
        }
    }

    // -------------------------------------------------------------------------
    // 6. Intercept YouTube's on-screen & autoplay Next / Previous handlers (exact safe ABI matches)
    // -------------------------------------------------------------------------
    unsigned int numClasses = 0;
    Class *classes = objc_copyClassList(&numClasses);
    if (classes) {
        NSArray<NSString *> *nextZeroSels = @[
            @"didPressNext", @"didTapNext", @"didPressNextButton", @"didTapNextButton",
            @"playNextVideo", @"playNext", @"playNextMedia", @"autoplayNextVideo"
        ];
        NSArray<NSString *> *nextOneObjSels = @[
            @"didPressNext:", @"didTapNext:", @"didPressNextButton:", @"didTapNextButton:",
            @"didPressNextWithSender:", @"playerOverlayDidTapNext:"
        ];
        NSArray<NSString *> *prevZeroSels = @[
            @"didPressPrevious", @"didTapPrevious", @"didPressPreviousButton", @"didTapPreviousButton",
            @"playPreviousVideo", @"playPrevious", @"playPreviousMedia"
        ];
        NSArray<NSString *> *prevOneObjSels = @[
            @"didPressPrevious:", @"didTapPrevious:", @"didPressPreviousButton:", @"didTapPreviousButton:",
            @"didPressPreviousWithSender:", @"playerOverlayDidTapPrevious:"
        ];

        for (unsigned int i = 0; i < numClasses; i++) {
            Class cls = classes[i];
            const char *cname = class_getName(cls);
            if (!cname) continue;
            NSString *className = [NSString stringWithUTF8String:cname];

            // Restrict strictly to YouTube player/autoplay/watch controller classes
            if (!([className hasPrefix:@"YT"] || [className hasPrefix:@"YTM"])) continue;
            BOOL relevant =
                [className rangeOfString:@"Autoplay" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"Watch" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"Player" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"Queue" options:NSCaseInsensitiveSearch].location != NSNotFound ||
                [className rangeOfString:@"Overlay" options:NSCaseInsensitiveSearch].location != NSNotFound;
            if (!relevant) continue;

            // Hook only methods directly implemented by this class (avoid double-swizzling inherited methods)
            unsigned int mCount = 0;
            Method *ownMethods = class_copyMethodList(cls, &mCount);
            if (!ownMethods) continue;

            for (unsigned int j = 0; j < mCount; j++) {
                Method mm = ownMethods[j];
                SEL sel = method_getName(mm);
                const char *sn = sel_getName(sel);
                const char *enc = method_getTypeEncoding(mm);
                if (!sn || !enc || enc[0] != 'v') continue; // Strictly void return only!
                NSString *selStr = [NSString stringWithUTF8String:sn];
                unsigned int nArgs = method_getNumberOfArguments(mm);

                if (nArgs == 2 && [nextZeroSels containsObject:selStr]) {
                    IMP origImp = method_getImplementation(mm);
                    typedef void (*OrigFn)(id, SEL);
                    OrigFn origFn = (OrigFn)origImp;
                    NSString *hitTag = [NSString stringWithFormat:@"%@.NEXT.%@", className, selStr];
                    method_setImplementation(mm, imp_implementationWithBlock(^(id _self) {
                        [settings recordHookHit:hitTag];
                        if (settings.enabled && rs_yt_effective_video_count() > 1 && rs_yt_jump_random_next()) {
                            return;
                        }
                        origFn(_self, sel);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@] (random jump)", className, selStr]];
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
                        if (settings.enabled && rs_yt_effective_video_count() > 1 && rs_yt_jump_random_next()) {
                            return;
                        }
                        origFn(_self, sel, arg);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@] (random jump)", className, selStr]];
                } else if (nArgs == 2 && [prevZeroSels containsObject:selStr]) {
                    IMP origImp = method_getImplementation(mm);
                    typedef void (*OrigFn)(id, SEL);
                    OrigFn origFn = (OrigFn)origImp;
                    NSString *hitTag = [NSString stringWithFormat:@"%@.PREV.%@", className, selStr];
                    method_setImplementation(mm, imp_implementationWithBlock(^(id _self) {
                        [settings recordHookHit:hitTag];
                        if (settings.enabled && rs_yt_effective_video_count() > 1 && rs_yt_jump_prev()) {
                            return;
                        }
                        origFn(_self, sel);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@] (history prev)", className, selStr]];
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
                        if (settings.enabled && rs_yt_effective_video_count() > 1 && rs_yt_jump_prev()) {
                            return;
                        }
                        origFn(_self, sel, arg);
                    }));
                    [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@] (history prev)", className, selStr]];
                }
            }
            free(ownMethods);
        }
        free(classes);
    }

    // -------------------------------------------------------------------------
    // 7. Track Now Playing transitions for Reduce Session Repeats
    // -------------------------------------------------------------------------
    Class npClass = [MPNowPlayingInfoCenter class];
    SEL setInfoSel = @selector(setNowPlayingInfo:);
    Method m = class_getInstanceMethod(npClass, setInfoSel);
    if (m) {
        IMP origImp = method_getImplementation(m);
        typedef void (*OrigSetInfo)(id, SEL, NSDictionary *);
        OrigSetInfo origFn = (OrigSetInfo)origImp;
        __block NSString *lastTitle = @"";
        IMP newImp = imp_implementationWithBlock(^(id _self, NSDictionary *info) {
            if ([info isKindOfClass:[NSDictionary class]]) {
                NSString *title = info[MPMediaItemPropertyTitle] ?: @"";
                if (title.length > 0 && ![title isEqualToString:lastTitle]) {
                    lastTitle = title;
                    [settings recordPlayForKey:title];
                }
            }
            origFn(_self, setInfoSel, info);
        });
        method_setImplementation(m, newImp);
        [settings logHook:@"Hooked -[MPNowPlayingInfoCenter setNowPlayingInfo:]"];
    }
}

static NSString *rs_build_youtube_diagnostics(void) {
    RawShuffleSettings *s = [RawShuffleSettings shared];
    NSString *ver = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"?";
    NSString *bid = NSBundle.mainBundle.bundleIdentifier ?: @"?";

    NSArray<NSString *> *nextPrevClasses = rs_scan_classes_for_diagnostics(
        @[@"YTAutoplayController", @"YTAutonav", @"YTWatchController", @"YTMainAppVideoPlayerOverlay", @"YTNowPlaying"],
        @[@"next", @"prev", @"autoplay", @"transition", @"playVideo"],
        25
    );

    NSMutableString *out = [NSMutableString string];
    [out appendFormat:@"=== RawShuffleYT v1.2.8 (Order-Preserving Jump) Diagnostics ===\n"];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | Random Jumps: %lu\n",
     s.enabled ? @"YES" : @"NO", s.reduceRepeats ? @"YES" : @"NO", (unsigned long)s.shuffleCount];
    [out appendFormat:@"Indexed Videos: %lu | Current Pos: #%ld | History Depth: %lu | SectionCtrl: %@ | ColVC: %@\n\n",
     (unsigned long)gOrderedVideoIDs.count,
     (long)(gCurrentVideoPos + 1),
     (unsigned long)gHistoryStack.count,
     gSectionController ? @"OK" : @"nil",
     gCollectionVC ? @"OK" : @"nil"];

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

    if (gPanelNotes.count > 0) {
        [out appendString:@"\n--- Panel & Jump Log ---\n"];
        @synchronized(gPanelNotes) {
            for (NSString *n in gPanelNotes) {
                [out appendFormat:@"• %@\n", n];
            }
        }
    }

    [out appendString:@"\n--- Autoplay / Next / Prev Candidates ---\n"];
    for (NSString *d in nextPrevClasses) {
        [out appendFormat:@"• %@\n", d];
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
                NSUInteger total = gOrderedVideoIDs.count;
                if (total > 0 && gCurrentVideoPos >= 0) {
                    return [NSString stringWithFormat:@"#%ld/%lu", (long)(gCurrentVideoPos + 1), (unsigned long)total];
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
