// RawShuffleYT.m — True CSPRNG Shuffle Tweak for YouTube iOS (YouMod / uYouEnhanced / LiveContainer)
// Zero CydiaSubstrate dependency — links only Foundation, UIKit, Security, MediaPlayer.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "../Shared/RawShuffleCore.h"
#import "../Shared/RawShuffleHUD.h"
#import "../Shared/RawShuffleSwizzle.h"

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

static void rs_install_youtube_hooks(void) {
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    unsigned int numClasses = 0;
    Class *classes = objc_copyClassList(&numClasses);
    if (!classes) return;

    NSArray<NSString *> *targetPrefixes = @[@"YT", @"YTM", @"ML", @"ELM"];
    NSArray<NSString *> *targetSubstrings = @[@"Queue", @"Playlist", @"Shuffle", @"WatchNext"];
    NSArray<NSString *> *shuffleArraySelectors = @[
        @"shuffledVideos:", @"shuffleVideos:", @"shuffledItems:", @"shuffleItems:", @"shuffledQueue:"
    ];
    NSArray<NSString *> *shuffleGetterSelectors = @[
        @"shuffledItems", @"shuffledVideos", @"shuffledQueueItems"
    ];

    for (unsigned int i = 0; i < numClasses; i++) {
        Class cls = classes[i];
        const char *cname = class_getName(cls);
        if (!cname) continue;
        NSString *className = [NSString stringWithUTF8String:cname];

        BOOL hasPrefix = NO;
        for (NSString *p in targetPrefixes) {
            if ([className hasPrefix:p]) { hasPrefix = YES; break; }
        }
        if (!hasPrefix) continue;

        BOOL hasSub = NO;
        for (NSString *sub in targetSubstrings) {
            if ([className rangeOfString:sub options:NSCaseInsensitiveSearch].location != NSNotFound) {
                hasSub = YES;
                break;
            }
        }
        if (!hasSub) continue;

        for (NSString *selName in shuffleArraySelectors) {
            SEL sel = NSSelectorFromString(selName);
            if (rs_swizzle_array_transformer(cls, sel, ^NSArray *(id target, NSArray *inputArray, NSArray *origOutput) {
                if (!settings.enabled || inputArray.count <= 1) return origOutput;
                settings.shuffleCount++;
                if (settings.reduceRepeats) {
                    return rs_weighted_shuffle_array(inputArray, nil, settings.sessionPlayCounts, ^NSString *(id item) {
                        return rs_yt_item_key(item);
                    });
                }
                return rs_csprng_shuffle_array(inputArray, nil);
            })) {
                [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", className, selName]];
            }
        }

        for (NSString *selName in shuffleGetterSelectors) {
            SEL sel = NSSelectorFromString(selName);
            if (rs_swizzle_array_getter(cls, sel, ^NSArray *(id target, NSArray *origArray) {
                if (!settings.enabled || origArray.count <= 1) return origArray;
                settings.shuffleCount++;
                if (settings.reduceRepeats) {
                    return rs_weighted_shuffle_array(origArray, nil, settings.sessionPlayCounts, ^NSString *(id item) {
                        return rs_yt_item_key(item);
                    });
                }
                return rs_csprng_shuffle_array(origArray, nil);
            })) {
                [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", className, selName]];
            }
        }
    }

    free(classes);

    // Track Now Playing transitions for Reduce Session Repeats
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

    NSArray<NSString *> *discovered = rs_scan_classes_for_diagnostics(
        @[@"YTQueue", @"YTMQueue", @"YTPlaylistPanel", @"YTWatchController", @"YTPlayerViewController"],
        @[@"shuffle", @"playNext", @"nextVideo", @"queue", @"playlist", @"index"],
        45
    );

    NSMutableString *out = [NSMutableString string];
    [out appendFormat:@"=== RawShuffleYT Diagnostics ===\n"];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | Shuffles: %lu\n\n",
     s.enabled ? @"YES" : @"NO", s.reduceRepeats ? @"YES" : @"NO", (unsigned long)s.shuffleCount];
    [out appendString:@"--- Active Hooks ---\n"];
    for (NSString *h in s.hookLog) {
        [out appendFormat:@"• %@\n", h];
    }
    [out appendString:@"\n--- Discovered YouTube Queue/Shuffle Classes ---\n"];
    for (NSString *d in discovered) {
        [out appendFormat:@"• %@\n", d];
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
