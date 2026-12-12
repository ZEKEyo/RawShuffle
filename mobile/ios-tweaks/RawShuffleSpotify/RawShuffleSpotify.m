// RawShuffleSpotify.m — True CSPRNG Shuffle Tweak for Spotify iOS (EeveeSpotifyReincarnated / LiveContainer)
// Zero CydiaSubstrate dependency — links only Foundation, UIKit, Security, MediaPlayer.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "../Shared/RawShuffleCore.h"
#import "../Shared/RawShuffleHUD.h"
#import "../Shared/RawShuffleSwizzle.h"

static NSString *rs_spotify_item_key(id item) {
    if (!item) return @"";
    if ([item respondsToSelector:@selector(URI)]) {
        id uri = ((id (*)(id, SEL))objc_msgSend)(item, @selector(URI));
        if (uri) return [uri description];
    }
    if ([item respondsToSelector:@selector(trackURI)]) {
        id uri = ((id (*)(id, SEL))objc_msgSend)(item, @selector(trackURI));
        if (uri) return [uri description];
    }
    return [item description] ?: @"";
}

static void rs_install_spotify_hooks(void) {
    RawShuffleSettings *settings = [RawShuffleSettings shared];

    // 1. Hook NSURLSession / playlist-shuffle array methods dynamically across loaded Spotify classes
    unsigned int numClasses = 0;
    Class *classes = objc_copyClassList(&numClasses);
    if (!classes) return;

    NSArray<NSString *> *targetSubstrings = @[
        @"Shuffle", @"PlayerQueue", @"ContextPage", @"PlayContext", @"SPTPlayer", @"TrackList"
    ];
    NSArray<NSString *> *shuffleArraySelectors = @[
        @"shuffledTracks:", @"shuffleTracks:", @"shuffledItems:", @"shuffleArray:", @"shuffledList:"
    ];
    NSArray<NSString *> *shuffleGetterSelectors = @[
        @"shuffledTracks", @"shuffledItems"
    ];

    for (unsigned int i = 0; i < numClasses; i++) {
        Class cls = classes[i];
        const char *cname = class_getName(cls);
        if (!cname) continue;
        NSString *className = [NSString stringWithUTF8String:cname];

        // Skip Apple system frameworks
        if ([className hasPrefix:@"NS"] || [className hasPrefix:@"UI"] ||
            [className hasPrefix:@"CA"] || [className hasPrefix:@"CF"] ||
            [className hasPrefix:@"_"]  || [className hasPrefix:@"RawShuffle"]) {
            continue;
        }

        BOOL candidate = NO;
        for (NSString *sub in targetSubstrings) {
            if ([className rangeOfString:sub options:NSCaseInsensitiveSearch].location != NSNotFound) {
                candidate = YES;
                break;
            }
        }
        if (!candidate) continue;

        for (NSString *selName in shuffleArraySelectors) {
            SEL sel = NSSelectorFromString(selName);
            if (rs_swizzle_array_transformer(cls, sel, ^NSArray *(id target, NSArray *inputArray, NSArray *origOutput) {
                if (!settings.enabled || inputArray.count <= 1) return origOutput;
                settings.shuffleCount++;
                if (settings.reduceRepeats) {
                    return rs_weighted_shuffle_array(inputArray, nil, settings.sessionPlayCounts, ^NSString *(id item) {
                        return rs_spotify_item_key(item);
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
                        return rs_spotify_item_key(item);
                    });
                }
                return rs_csprng_shuffle_array(origArray, nil);
            })) {
                [settings logHook:[NSString stringWithFormat:@"Hooked -[%@ %@]", className, selName]];
            }
        }
    }

    free(classes);

    // 2. Track Now Playing transitions via MPNowPlayingInfoCenter to feed Reduce Session Repeats
    Class npClass = [MPNowPlayingInfoCenter class];
    SEL setInfoSel = @selector(setNowPlayingInfo:);
    Method m = class_getInstanceMethod(npClass, setInfoSel);
    if (m) {
        IMP origImp = method_getImplementation(m);
        typedef void (*OrigSetInfo)(id, SEL, NSDictionary *);
        OrigSetInfo origFn = (OrigSetInfo)origImp;
        __block NSString *lastTrackKey = @"";
        IMP newImp = imp_implementationWithBlock(^(id _self, NSDictionary *info) {
            if ([info isKindOfClass:[NSDictionary class]]) {
                NSString *title = info[MPMediaItemPropertyTitle] ?: @"";
                NSString *artist = info[MPMediaItemPropertyArtist] ?: @"";
                NSString *key = [NSString stringWithFormat:@"%@ — %@", title, artist];
                if (title.length > 0 && ![key isEqualToString:lastTrackKey]) {
                    lastTrackKey = key;
                    [settings recordPlayForKey:key];
                }
            }
            origFn(_self, setInfoSel, info);
        });
        method_setImplementation(m, newImp);
        [settings logHook:@"Hooked -[MPNowPlayingInfoCenter setNowPlayingInfo:]"];
    }
}

static NSString *rs_build_spotify_diagnostics(void) {
    RawShuffleSettings *s = [RawShuffleSettings shared];
    NSString *ver = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"?";
    NSString *bid = NSBundle.mainBundle.bundleIdentifier ?: @"?";

    NSArray<NSString *> *discovered = rs_scan_classes_for_diagnostics(
        @[@"SPTPlayer", @"SPTStatefulPlayer", @"PlayOptions", @"Shuffle", @"PlayerQueue", @"ContextPlayer"],
        @[@"shuffle", @"nextTrack", @"skipToNext", @"playContext", @"queue", @"tracks"],
        45
    );

    NSMutableString *out = [NSMutableString string];
    [out appendFormat:@"=== RawShuffleSpotify Diagnostics ===\n"];
    [out appendFormat:@"App: %@ (v%@)\n", bid, ver];
    [out appendFormat:@"Enabled: %@ | ReduceRepeats: %@ | Shuffles: %lu\n\n",
     s.enabled ? @"YES" : @"NO", s.reduceRepeats ? @"YES" : @"NO", (unsigned long)s.shuffleCount];
    [out appendString:@"--- Active Hooks ---\n"];
    for (NSString *h in s.hookLog) {
        [out appendFormat:@"• %@\n", h];
    }
    [out appendString:@"\n--- Discovered Spotify Player/Shuffle Classes ---\n"];
    for (NSString *d in discovered) {
        [out appendFormat:@"• %@\n", d];
    }
    return out;
}

__attribute__((constructor))
static void RawShuffleSpotifyInit(void) {
    @autoreleasepool {
        // Defer slightly so Spotify's Swift/ObjC frameworks finish loading inside LiveContainer
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            rs_install_spotify_hooks();
            [[RawShuffleHUD shared] installWithAppTag:@"Spotify" diagnosticsBuilder:^NSString *{
                return rs_build_spotify_diagnostics();
            }];
        });
    }
}
