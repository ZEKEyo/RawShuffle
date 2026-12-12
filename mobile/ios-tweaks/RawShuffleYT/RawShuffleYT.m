// RawShuffleYT.m — Deep Native CSPRNG Queue Shuffle Tweak for YouTube iOS (v21.45.4 / YouMod / LiveContainer)
// Zero CydiaSubstrate dependency — pure ObjC runtime swizzling on YTQueueShuffleController & YTQueueItemsController.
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

    // -------------------------------------------------------------------------
    // 1. YTQueueShuffleController: capture itemsController, force local CSPRNG shuffle,
    //    and override index mapping bijections (unshuffled <-> shuffled)
    // -------------------------------------------------------------------------
    if (shuffleCtrlCls) {
        // 1a. initWithQueueItemsController: [@24@0:8@16]
        SEL initSel = NSSelectorFromString(@"initWithQueueItemsController:");
        Method mInit = class_getInstanceMethod(shuffleCtrlCls, initSel);
        if (mInit && method_getNumberOfArguments(mInit) == 3) {
            IMP origImp = method_getImplementation(mInit);
            typedef id (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            IMP newImp = imp_implementationWithBlock(^id(id _self, id itemsCtrl) {
                id obj = origFn(_self, initSel, itemsCtrl);
                if (obj && itemsCtrl) {
                    objc_setAssociatedObject(obj, kRSItemsControllerKey, itemsCtrl, OBJC_ASSOCIATION_ASSIGN);
                    [settings recordHookHit:@"YTQueueShuffleController.init"];
                }
                return obj;
            });
            method_setImplementation(mInit, newImp);
            [settings logHook:@"Hooked -[YTQueueShuffleController initWithQueueItemsController:]"];
        }

        // 1b. shouldServerShuffle [B16@0:8] -> Force client-side shuffle so YouTube's server cannot override with biased subset
        SEL srvSel = NSSelectorFromString(@"shouldServerShuffle");
        Method mSrv = class_getInstanceMethod(shuffleCtrlCls, srvSel);
        if (mSrv && method_getNumberOfArguments(mSrv) == 2) {
            const char *enc = method_getTypeEncoding(mSrv);
            if (enc && (enc[0] == 'B' || enc[0] == 'c')) {
                IMP origImp = method_getImplementation(mSrv);
                typedef BOOL (*OrigFn)(id, SEL);
                OrigFn origFn = (OrigFn)origImp;
                IMP newImp = imp_implementationWithBlock(^BOOL(id _self) {
                    [settings recordHookHit:@"YTQueueShuffleController.shouldServerShuffle"];
                    if (settings.enabled) return NO;
                    return origFn(_self, srvSel);
                });
                method_setImplementation(mSrv, newImp);
                [settings logHook:@"Hooked -[YTQueueShuffleController shouldServerShuffle] (forces local CSPRNG)"];
            }
        }

        // 1c. setShuffleMode:forceApply:nowPlayingIndex:nowPlayingVideoID:completion: [v52@0:8Q16B24Q28@36@?44]
        SEL setModeSel = NSSelectorFromString(@"setShuffleMode:forceApply:nowPlayingIndex:nowPlayingVideoID:completion:");
        Method mSetMode = class_getInstanceMethod(shuffleCtrlCls, setModeSel);
        if (mSetMode && method_getNumberOfArguments(mSetMode) == 7) {
            IMP origImp = method_getImplementation(mSetMode);
            typedef void (*OrigFn)(id, SEL, NSUInteger, BOOL, NSUInteger, id, id);
            OrigFn origFn = (OrigFn)origImp;
            IMP newImp = imp_implementationWithBlock(^(id _self, NSUInteger mode, BOOL forceApply, NSUInteger nowPlayingIdx, id videoID, id completion) {
                [settings recordHookHit:@"YTQueueShuffleController.setShuffleMode"];
                id itemsCtrl = objc_getAssociatedObject(_self, kRSItemsControllerKey);
                if (settings.enabled && mode != 0 && itemsCtrl) {
                    rs_yt_install_permutation(_self, itemsCtrl, mode, nowPlayingIdx);
                } else {
                    rs_yt_clear_perm(_self, itemsCtrl);
                }
                origFn(_self, setModeSel, mode, forceApply, nowPlayingIdx, videoID, completion);
                // Re-sync after origFn in case origFn rebuilt items
                if (settings.enabled && mode != 0 && itemsCtrl) {
                    NSDictionary *perm = objc_getAssociatedObject(_self, kRSPermutationKey);
                    NSArray *unshuffled = rs_yt_get_unshuffled_items(itemsCtrl);
                    NSArray *s2u = perm[@"s2u"];
                    if (!s2u || s2u.count != unshuffled.count) {
                        rs_yt_install_permutation(_self, itemsCtrl, mode, nowPlayingIdx);
                    }
                }
            });
            method_setImplementation(mSetMode, newImp);
            [settings logHook:@"Hooked -[YTQueueShuffleController setShuffleMode:forceApply:nowPlayingIndex:nowPlayingVideoID:completion:]"];
        }

        // 1d. unshuffledIndexForQueueItemAppearingAtIndex: [Q24@0:8Q16]
        SEL u2iSel = NSSelectorFromString(@"unshuffledIndexForQueueItemAppearingAtIndex:");
        Method mU2I = class_getInstanceMethod(shuffleCtrlCls, u2iSel);
        if (mU2I && method_getNumberOfArguments(mU2I) == 3) {
            IMP origImp = method_getImplementation(mU2I);
            typedef NSUInteger (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            IMP newImp = imp_implementationWithBlock(^NSUInteger(id _self, NSUInteger shuffledIdx) {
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
            });
            method_setImplementation(mU2I, newImp);
            [settings logHook:@"Hooked -[YTQueueShuffleController unshuffledIndexForQueueItemAppearingAtIndex:]"];
        }

        // 1e. shuffledIndexForQueueItemAtUnshuffledIndex: [Q24@0:8Q16]
        SEL i2sSel = NSSelectorFromString(@"shuffledIndexForQueueItemAtUnshuffledIndex:");
        Method mI2S = class_getInstanceMethod(shuffleCtrlCls, i2sSel);
        if (mI2S && method_getNumberOfArguments(mI2S) == 3) {
            IMP origImp = method_getImplementation(mI2S);
            typedef NSUInteger (*OrigFn)(id, SEL, NSUInteger);
            OrigFn origFn = (OrigFn)origImp;
            IMP newImp = imp_implementationWithBlock(^NSUInteger(id _self, NSUInteger unshuffledIdx) {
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
            });
            method_setImplementation(mI2S, newImp);
            [settings logHook:@"Hooked -[YTQueueShuffleController shuffledIndexForQueueItemAtUnshuffledIndex:]"];
        }

        // 1f. Invalidate permutation safely on queue clear / insert / remove / move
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

        for (NSString *mutName in @[@"queueItemInsertedAtIndex:", @"queueItemRemovedAtIndex:"]) {
            SEL mSel = NSSelectorFromString(mutName);
            Method mm = class_getInstanceMethod(shuffleCtrlCls, mSel);
            if (mm && method_getNumberOfArguments(mm) == 3) {
                IMP origImp = method_getImplementation(mm);
                typedef void (*OrigFn)(id, SEL, NSUInteger);
                OrigFn origFn = (OrigFn)origImp;
                method_setImplementation(mm, imp_implementationWithBlock(^(id _self, NSUInteger idx) {
                    origFn(_self, mSel, idx);
                    id itemsCtrl = objc_getAssociatedObject(_self, kRSItemsControllerKey);
                    NSNumber *modeNum = objc_getAssociatedObject(_self, kRSActiveShuffleModeKey);
                    if (settings.enabled && modeNum.unsignedIntegerValue != 0 && itemsCtrl) {
                        rs_yt_install_permutation(_self, itemsCtrl, modeNum.unsignedIntegerValue, 0);
                    } else {
                        rs_yt_clear_perm(_self, itemsCtrl);
                    }
                }));
                [settings logHook:[NSString stringWithFormat:@"Hooked -[YTQueueShuffleController %@]", mutName]];
            }
        }
    }

    // -------------------------------------------------------------------------
    // 2. YTQueueItemsController: keep queueItems consistent with our CSPRNG permutation
    //    and automatically mix newly appended continuation items (100+ song playlists!)
    // -------------------------------------------------------------------------
    if (itemsCtrlCls) {
        SEL qItemsSel = NSSelectorFromString(@"queueItems");
        if (rs_swizzle_array_getter(itemsCtrlCls, qItemsSel, ^NSArray *(id target, NSArray *origArray) {
            if (!settings.enabled || origArray.count <= 1) return origArray;
            SEL modeSel = NSSelectorFromString(@"shuffleMode");
            if ([target respondsToSelector:modeSel]) {
                NSUInteger mode = ((NSUInteger (*)(id, SEL))objc_msgSend)(target, modeSel);
                if (mode == 0) return origArray;
            }
            NSDictionary *perm = objc_getAssociatedObject(target, kRSPermutationKey);
            NSArray<NSNumber *> *s2u = perm[@"s2u"];
            NSArray *unshuffled = rs_yt_get_unshuffled_items(target);
            if (s2u && unshuffled && s2u.count == unshuffled.count && unshuffled.count == origArray.count) {
                NSMutableArray *mapped = [NSMutableArray arrayWithCapacity:s2u.count];
                for (NSNumber *uNum in s2u) {
                    NSUInteger uIdx = uNum.unsignedIntegerValue;
                    if (uIdx < unshuffled.count) {
                        [mapped addObject:unshuffled[uIdx]];
                    }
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

        SEL appSel = NSSelectorFromString(@"appendQueueItems:");
        Method mApp = class_getInstanceMethod(itemsCtrlCls, appSel);
        if (mApp && method_getNumberOfArguments(mApp) == 3) {
            IMP origImp = method_getImplementation(mApp);
            typedef void (*OrigFn)(id, SEL, id);
            OrigFn origFn = (OrigFn)origImp;
            method_setImplementation(mApp, imp_implementationWithBlock(^(id _self, id newItems) {
                origFn(_self, appSel, newItems);
                if (!settings.enabled) return;
                SEL modeSel = NSSelectorFromString(@"shuffleMode");
                if ([_self respondsToSelector:modeSel]) {
                    NSUInteger mode = ((NSUInteger (*)(id, SEL))objc_msgSend)(_self, modeSel);
                    if (mode != 0) {
                        [settings recordHookHit:@"YTQueueItemsController.appendQueueItems"];
                        rs_yt_install_permutation(nil, _self, mode, 0);
                    }
                }
            }));
            [settings logHook:@"Hooked -[YTQueueItemsController appendQueueItems:]"];
        }
    }

    // -------------------------------------------------------------------------
    // 3. Track Now Playing transitions for Reduce Session Repeats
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
    [out appendFormat:@"=== RawShuffleYT v1.2.5 Diagnostics ===\n"];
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
