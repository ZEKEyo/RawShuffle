// RawShuffleYT.m — Deep Native CSPRNG Queue Shuffle Tweak for YouTube iOS (v21.45.4 / YouMod / LiveContainer)
// Zero CydiaSubstrate dependency — pure ObjC runtime swizzling on YTQueueItemsController, YTQueueShuffleController & YTQueueController.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "../Shared/RawShuffleCore.h"
#import "../Shared/RawShuffleHUD.h"
#import "../Shared/RawShuffleSwizzle.h"

static const void *kRSItemsControllerKey = &kRSItemsControllerKey;
static const void *kRSPermutationKey = &kRSPermutationKey;
static const void *kRSActiveShuffleModeKey = &kRSActiveShuffleModeKey;

static NSString *rs_yt_item_key(id item) {
    if (!item) return @"";
    if ([item respondsToSelector:@selector(videoID)]) {
        id vid = ((id (*)(id, SEL))objc_msgSend)(item, @selector(videoID));
        if (vid) return [vid description];
    }
    if ([item respondsToSelector:@selector(videoId)]) {
        id vid = ((id (*)(id, SEL))objc_msgSend)(item, @selector(videoId));
        if (vid) return [vid description];
    }
    return [item description] ?: @"";
}

static NSArray *rs_yt_get_unshuffled_items(id itemsController) {
    if (!itemsController) return nil;
    SEL sel = @selector(queueItemsUnshuffled);
    if (![itemsController respondsToSelector:sel]) return nil;
    id res = ((id (*)(id, SEL))objc_msgSend)(itemsController, sel);
    return [res isKindOfClass:[NSArray class]] ? (NSArray *)res : nil;
}

static NSArray *rs_yt_shuffle_items_array(NSArray *items, BOOL pinFirst) {
    if (![items isKindOfClass:[NSArray class]] || items.count <= 1) return items;
    RawShuffleSettings *settings = [RawShuffleSettings shared];
    id firstObj = pinFirst ? items.firstObject : nil;
    NSArray *shuffled = nil;
    if (settings.reduceRepeats) {
        shuffled = rs_weighted_shuffle_array(items, firstObj, settings.sessionPlayCounts, ^NSString *(id item) {
            return rs_yt_item_key(item);
        });
    } else {
        shuffled = rs_csprng_shuffle_array(items, firstObj);
    }
    settings.shuffleCount++;
    return shuffled;
}

static void rs_yt_clear_perm(id shuffleController, id itemsController) {
    if (shuffleController) {
        objc_setAssociatedObject(shuffleController, kRSPermutationKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        objc_setAssociatedObject(shuffleController, kRSActiveShuffleModeKey, @(0), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    if (itemsController) {
        objc_setAssociatedObject(itemsController, kRSPermutationKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
}

static void rs_yt_install_permutation(id shuffleController, id itemsController, NSUInteger shuffleMode, NSUInteger nowPlayingIdx) {
    if (!itemsController) return;
    NSArray *unshuffled = rs_yt_get_unshuffled_items(itemsController);
    if (unshuffled.count <= 1) {
        rs_yt_clear_perm(shuffleController, itemsController);
        return;
    }

    RawShuffleSettings *settings = [RawShuffleSettings shared];
    NSDictionary *perm = rs_build_index_permutation(
        unshuffled.count,
        nowPlayingIdx,
        settings.reduceRepeats,
        unshuffled,
        settings.sessionPlayCounts,
        ^NSString *(id item) { return rs_yt_item_key(item); }
    );

    if (shuffleController) {
        objc_setAssociatedObject(shuffleController, kRSPermutationKey, perm, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        objc_setAssociatedObject(shuffleController, kRSActiveShuffleModeKey, @(shuffleMode), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
    objc_setAssociatedObject(itemsController, kRSPermutationKey, perm, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    settings.shuffleCount++;
}

static void rs_install_youtube_hooks(void) {
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    Class shuffleCtrlCls = NSClassFromString(@"YTQueueShuffleController");
    Class itemsCtrlCls = NSClassFromString(@"YTQueueItemsController");
    Class queueCtrlCls = NSClassFromString(@"YTQueueController");
    Class panelCoordCls = NSClassFromString(@"YTPlaylistPanelActionCoordinator");

    // -------------------------------------------------------------------------
    // 1. YTQueueShuffleController (local + server shuffle + toggle button)
    // -------------------------------------------------------------------------
    if (shuffleCtrlCls) {
        SEL initSel = NSSelectorFromString(@"initWithQueueItemsController:");
        Method mInit = class_getInstanceMethod(shuffleCtrlCls, initSel);
        if (mInit && method_getNumberOfArguments(mInit) == 3) {
            IMP origImp = method_getImplementation(mInit);
            typedef id (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mInit, imp_implementationWithBlock(^id(id _self, id itemsCtrl) {
                id obj = origFn(_self, initSel, itemsCtrl);
                if (obj && itemsCtrl) {
                    objc_setAssociatedObject(obj, kRSItemsControllerKey, itemsCtrl, OBJC_ASSOCIATION_ASSIGN);
                    [settings recordHookHit:@"YTQueueShuffleController.init"];
                }
                return obj;
            }));
            [settings logHook:@"Hooked -[YTQueueShuffleController initWithQueueItemsController:]"];
        }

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
                [settings logHook:@"Hooked -[YTQueueShuffleController shouldServerShuffle]"];
            }
        }

        // loadShuffleModeFromToggleButtonRenderer: [B24@0:8@16]
        SEL loadModeSel = NSSelectorFromString(@"loadShuffleModeFromToggleButtonRenderer:");
        Method mLoadMode = class_getInstanceMethod(shuffleCtrlCls, loadModeSel);
        if (mLoadMode && method_getNumberOfArguments(mLoadMode) == 3) {
            IMP origImp = method_getImplementation(mLoadMode);
            typedef BOOL (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mLoadMode, imp_implementationWithBlock(^BOOL(id _self, id renderer) {
                BOOL res = origFn(_self, loadModeSel, renderer);
                [settings recordHookHit:@"YTQueueShuffleController.loadShuffleMode"];
                id itemsCtrl = objc_getAssociatedObject(_self, kRSItemsControllerKey);
                if (settings.enabled && res && itemsCtrl) {
                    rs_yt_install_permutation(_self, itemsCtrl, 1, 0);
                }
                return res;
            }));
            [settings logHook:@"Hooked -[YTQueueShuffleController loadShuffleModeFromToggleButtonRenderer:]"];
        }

        // serverShuffleWithShuffleMode:nowPlayingIndex:nowPlayingVideoID:completion: [v48@0:8Q16Q24@32@?40]
        SEL srvShufSel = NSSelectorFromString(@"serverShuffleWithShuffleMode:nowPlayingIndex:nowPlayingVideoID:completion:");
        Method mSrvShuf = class_getInstanceMethod(shuffleCtrlCls, srvShufSel);
        if (mSrvShuf && method_getNumberOfArguments(mSrvShuf) == 6) {
            IMP origImp = method_getImplementation(mSrvShuf);
            typedef void (*OrigFn)(id, SEL, NSUInteger, NSUInteger, id, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mSrvShuf, imp_implementationWithBlock(^(id _self, NSUInteger mode, NSUInteger npIdx, id vid, id completion) {
                [settings recordHookHit:@"YTQueueShuffleController.serverShuffle"];
                id itemsCtrl = objc_getAssociatedObject(_self, kRSItemsControllerKey);
                if (settings.enabled && mode != 0 && itemsCtrl) {
                    rs_yt_install_permutation(_self, itemsCtrl, mode, npIdx);
                    SEL setLocalSel = NSSelectorFromString(@"setShuffleMode:forceApply:nowPlayingIndex:nowPlayingVideoID:completion:");
                    if ([_self respondsToSelector:setLocalSel]) {
                        ((void (*)(id, SEL, NSUInteger, BOOL, NSUInteger, id, id))objc_msgSend)(
                            _self, setLocalSel, mode, YES, npIdx, vid, completion
                        );
                        return;
                    }
                }
                origFn(_self, srvShufSel, mode, npIdx, vid, completion);
            }));
            [settings logHook:@"Hooked -[YTQueueShuffleController serverShuffleWithShuffleMode:...]"];
        }

        SEL setModeSel = NSSelectorFromString(@"setShuffleMode:forceApply:nowPlayingIndex:nowPlayingVideoID:completion:");
        Method mSetMode = class_getInstanceMethod(shuffleCtrlCls, setModeSel);
        if (mSetMode && method_getNumberOfArguments(mSetMode) == 7) {
            IMP origImp = method_getImplementation(mSetMode);
            typedef void (*OrigFn)(id, SEL, NSUInteger, BOOL, NSUInteger, id, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mSetMode, imp_implementationWithBlock(^(id _self, NSUInteger mode, BOOL forceApply, NSUInteger nowPlayingIdx, id videoID, id completion) {
                [settings recordHookHit:@"YTQueueShuffleController.setShuffleMode"];
                id itemsCtrl = objc_getAssociatedObject(_self, kRSItemsControllerKey);
                if (settings.enabled && mode != 0 && itemsCtrl) {
                    rs_yt_install_permutation(_self, itemsCtrl, mode, nowPlayingIdx);
                } else {
                    rs_yt_clear_perm(_self, itemsCtrl);
                }
                origFn(_self, setModeSel, mode, forceApply, nowPlayingIdx, videoID, completion);
                if (settings.enabled && mode != 0 && itemsCtrl) {
                    NSDictionary *perm = objc_getAssociatedObject(_self, kRSPermutationKey);
                    NSArray *unshuffled = rs_yt_get_unshuffled_items(itemsCtrl);
                    NSArray *s2u = perm[@"s2u"];
                    if (!s2u || s2u.count != unshuffled.count) {
                        rs_yt_install_permutation(_self, itemsCtrl, mode, nowPlayingIdx);
                    }
                }
            }));
            [settings logHook:@"Hooked -[YTQueueShuffleController setShuffleMode:...]"];
        }

        SEL u2iSel = NSSelectorFromString(@"unshuffledIndexForQueueItemAppearingAtIndex:");
        Method mU2I = class_getInstanceMethod(shuffleCtrlCls, u2iSel);
        if (mU2I && method_getNumberOfArguments(mU2I) == 3) {
            IMP origImp = method_getImplementation(mU2I);
            typedef NSUInteger (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mU2I, imp_implementationWithBlock(^NSUInteger(id _self, NSUInteger shuffledIdx) {
                if (settings.enabled) {
                    NSDictionary *perm = objc_getAssociatedObject(_self, kRSPermutationKey);
                    NSArray<NSNumber *> *s2u = perm[@"s2u"];
                    if (s2u && shuffledIdx < s2u.count) {
                        id itemsCtrl = objc_getAssociatedObject(_self, kRSItemsControllerKey);
                        NSArray *unshuffled = rs_yt_get_unshuffled_items(itemsCtrl);
                        if (!unshuffled || unshuffled.count == s2u.count) {
                            [settings recordHookHit:@"YTQueueShuffleController.unshuffledIndex"];
                            return s2u[shuffledIdx].unsignedIntegerValue;
                        }
                    }
                }
                return origFn(_self, u2iSel, shuffledIdx);
            }));
            [settings logHook:@"Hooked -[YTQueueShuffleController unshuffledIndexForQueueItemAppearingAtIndex:]"];
        }

        SEL i2sSel = NSSelectorFromString(@"shuffledIndexForQueueItemAtUnshuffledIndex:");
        Method mI2S = class_getInstanceMethod(shuffleCtrlCls, i2sSel);
        if (mI2S && method_getNumberOfArguments(mI2S) == 3) {
            IMP origImp = method_getImplementation(mI2S);
            typedef NSUInteger (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mI2S, imp_implementationWithBlock(^NSUInteger(id _self, NSUInteger unshuffledIdx) {
                if (settings.enabled) {
                    NSDictionary *perm = objc_getAssociatedObject(_self, kRSPermutationKey);
                    NSArray<NSNumber *> *u2s = perm[@"u2s"];
                    if (u2s && unshuffledIdx < u2s.count) {
                        id itemsCtrl = objc_getAssociatedObject(_self, kRSItemsControllerKey);
                        NSArray *unshuffled = rs_yt_get_unshuffled_items(itemsCtrl);
                        if (!unshuffled || unshuffled.count == u2s.count) {
                            [settings recordHookHit:@"YTQueueShuffleController.shuffledIndex"];
                            return u2s[unshuffledIdx].unsignedIntegerValue;
                        }
                    }
                }
                return origFn(_self, i2sSel, unshuffledIdx);
            }));
            [settings logHook:@"Hooked -[YTQueueShuffleController shuffledIndexForQueueItemAtUnshuffledIndex:]"];
        }

        SEL clearSel = NSSelectorFromString(@"queueItemsDidClear");
        Method mClear = class_getInstanceMethod(shuffleCtrlCls, clearSel);
        if (mClear && method_getNumberOfArguments(mClear) == 2) {
            IMP origImp = method_getImplementation(mClear);
            typedef void (*OrigFn)(id, SEL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mClear, imp_implementationWithBlock(^(id _self) {
                rs_yt_clear_perm(_self, objc_getAssociatedObject(_self, kRSItemsControllerKey));
                origFn(_self, clearSel);
            }));
            [settings logHook:@"Hooked -[YTQueueShuffleController queueItemsDidClear]"];
        }
    }

    // -------------------------------------------------------------------------
    // 2. YTQueueItemsController: directly CSPRNG-shuffle queue creation & continuation batches
    //    when RawShuffle is enabled (works even when YouTube starts playback without setShuffleMode:!)
    // -------------------------------------------------------------------------
    if (itemsCtrlCls) {
        SEL initOmitSel = NSSelectorFromString(@"initWithQueueItems:omitUnplayableItems:");
        Method mInitOmit = class_getInstanceMethod(itemsCtrlCls, initOmitSel);
        if (mInitOmit && method_getNumberOfArguments(mInitOmit) == 4) {
            IMP origImp = method_getImplementation(mInitOmit);
            typedef id (*OrigFn)(id, SEL, id, BOOL);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mInitOmit, imp_implementationWithBlock(^id(id _self, id itemsObj, BOOL omit) {
                [settings recordHookHit:@"YTQueueItemsController.initWithQueueItemsOmit"];
                if (settings.enabled && [itemsObj isKindOfClass:[NSArray class]] && [(NSArray *)itemsObj count] > 1) {
                    itemsObj = rs_yt_shuffle_items_array((NSArray *)itemsObj, YES);
                }
                return origFn(_self, initOmitSel, itemsObj, omit);
            }));
            [settings logHook:@"Hooked -[YTQueueItemsController initWithQueueItems:omitUnplayableItems:]"];
        }

        SEL initSimpleSel = NSSelectorFromString(@"initWithQueueItems:");
        Method mInitSimple = class_getInstanceMethod(itemsCtrlCls, initSimpleSel);
        if (mInitSimple && method_getNumberOfArguments(mInitSimple) == 3) {
            IMP origImp = method_getImplementation(mInitSimple);
            typedef id (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mInitSimple, imp_implementationWithBlock(^id(id _self, id itemsObj) {
                [settings recordHookHit:@"YTQueueItemsController.initWithQueueItems"];
                if (settings.enabled && [itemsObj isKindOfClass:[NSArray class]] && [(NSArray *)itemsObj count] > 1) {
                    itemsObj = rs_yt_shuffle_items_array((NSArray *)itemsObj, YES);
                }
                return origFn(_self, initSimpleSel, itemsObj);
            }));
            [settings logHook:@"Hooked -[YTQueueItemsController initWithQueueItems:]"];
        }

        SEL appSel = NSSelectorFromString(@"appendQueueItems:");
        Method mApp = class_getInstanceMethod(itemsCtrlCls, appSel);
        if (mApp && method_getNumberOfArguments(mApp) == 3) {
            IMP origImp = method_getImplementation(mApp);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mApp, imp_implementationWithBlock(^(id _self, id newItems) {
                [settings recordHookHit:@"YTQueueItemsController.appendQueueItems"];
                if (settings.enabled && [newItems isKindOfClass:[NSArray class]] && [(NSArray *)newItems count] > 1) {
                    newItems = rs_yt_shuffle_items_array((NSArray *)newItems, NO);
                }
                origFn(_self, appSel, newItems);
            }));
            [settings logHook:@"Hooked -[YTQueueItemsController appendQueueItems:]"];
        }

        SEL qItemsSel = NSSelectorFromString(@"queueItems");
        if (rs_swizzle_array_getter(itemsCtrlCls, qItemsSel, ^NSArray *(id target, NSArray *origArray) {
            if (!settings.enabled || origArray.count <= 1) return origArray;
            NSDictionary *perm = objc_getAssociatedObject(target, kRSPermutationKey);
            NSArray<NSNumber *> *s2u = perm[@"s2u"];
            NSArray *unshuffled = rs_yt_get_unshuffled_items(target);
            if (s2u && unshuffled && s2u.count == unshuffled.count && unshuffled.count == origArray.count) {
                NSMutableArray *mapped = [NSMutableArray arrayWithCapacity:s2u.count];
                for (NSNumber *uNum in s2u) {
                    NSUInteger uIdx = uNum.unsignedIntegerValue;
                    if (uIdx < unshuffled.count) [mapped addObject:unshuffled[uIdx]];
                }
                if (mapped.count == unshuffled.count) {
                    [settings recordHookHit:@"YTQueueItemsController.queueItems"];
                    return [mapped copy];
                }
            }
            return origArray;
        })) {
            [settings logHook:@"Hooked -[YTQueueItemsController queueItems]"];
        }
    }

    // -------------------------------------------------------------------------
    // 3. YTQueueController & YTPlaylistPanelActionCoordinator instrumentation
    //    (captures exact playback queue & shuffle button lifecycle in YouTube v21.45.4)
    // -------------------------------------------------------------------------
    if (queueCtrlCls) {
        SEL loadPanelSel = NSSelectorFromString(@"loadPlaylistPanel:");
        Method mLP = class_getInstanceMethod(queueCtrlCls, loadPanelSel);
        if (mLP && method_getNumberOfArguments(mLP) == 3) {
            IMP origImp = method_getImplementation(mLP);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mLP, imp_implementationWithBlock(^(id _self, id panel) {
                [settings recordHookHit:@"YTQueueController.loadPlaylistPanel"];
                origFn(_self, loadPanelSel, panel);
            }));
            [settings logHook:@"Hooked -[YTQueueController loadPlaylistPanel:]"];
        }

        SEL autoTrSel = NSSelectorFromString(@"autoplayTransitionForIndex:");
        Method mAT = class_getInstanceMethod(queueCtrlCls, autoTrSel);
        if (mAT && method_getNumberOfArguments(mAT) == 3) {
            IMP origImp = method_getImplementation(mAT);
            typedef id (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mAT, imp_implementationWithBlock(^id(id _self, NSUInteger idx) {
                [settings recordHookHit:@"YTQueueController.autoplayTransitionForIndex"];
                return origFn(_self, autoTrSel, idx);
            }));
            [settings logHook:@"Hooked -[YTQueueController autoplayTransitionForIndex:]"];
        }

        SEL repSel = NSSelectorFromString(@"replaceItemsStartingAtIndexPath:withItemsFromWatchNextResponse:");
        Method mRep = class_getInstanceMethod(queueCtrlCls, repSel);
        if (mRep && method_getNumberOfArguments(mRep) == 4) {
            IMP origImp = method_getImplementation(mRep);
            typedef void (*OrigFn)(id, SEL, id, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mRep, imp_implementationWithBlock(^(id _self, id ip, id resp) {
                [settings recordHookHit:@"YTQueueController.replaceItemsFromWatchNext"];
                origFn(_self, repSel, ip, resp);
            }));
            [settings logHook:@"Hooked -[YTQueueController replaceItemsStartingAtIndexPath:...]"];
        }
    }

    if (panelCoordCls) {
        SEL tapShufSel = NSSelectorFromString(@"didTapShuffleButtonFromView:");
        Method mTap = class_getInstanceMethod(panelCoordCls, tapShufSel);
        if (mTap && method_getNumberOfArguments(mTap) == 3) {
            IMP origImp = method_getImplementation(mTap);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mTap, imp_implementationWithBlock(^(id _self, id view) {
                [settings recordHookHit:@"YTPlaylistPanelActionCoordinator.didTapShuffleButton"];
                origFn(_self, tapShufSel, view);
            }));
            [settings logHook:@"Hooked -[YTPlaylistPanelActionCoordinator didTapShuffleButtonFromView:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 4. Track Now Playing transitions for Reduce Session Repeats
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

    NSMutableString *out = [NSMutableString string];
    [out appendFormat:@"=== RawShuffleYT v1.2.6 Diagnostics ===\n"];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | Shuffles: %lu\n\n",
     s.enabled ? @"YES" : @"NO", s.reduceRepeats ? @"YES" : @"NO", (unsigned long)s.shuffleCount];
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
    return out;
}

__attribute__((constructor))
static void RawShuffleYTInit(void) {
    @autoreleasepool {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            rs_install_youtube_hooks();
            [[RawShuffleHUD shared] installWithAppTag:@"YouTube" diagnosticsBuilder:^NSString *{
                return rs_build_youtube_diagnostics();
            }];
        });
    }
}
