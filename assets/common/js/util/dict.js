class _DictUtil {
    get(key) {
        const data = this.data[key];
        for (let i = 0; i < data.length; i++) {
            data[i]['name'] = i18n(data[i]['name']);
        }
        return data;
    }

    result(key, value) {
        let res = undefined;
        let data = [];

        if (typeof key == "object") {
            data = key;
        } else {
            data = this.data[key];
        }

        if (!data) {
            return undefined;
        }

        data.forEach(item => {
            if (value == item.id) {
                res = item.name;
            }
        });

        if (res !== undefined) {
            res = i18n(res);
        }
        return res;
    }

    advanced(key, done = null) {
        if (key == undefined) {
            return;
        }
        if (typeof key == "object") {
            done && done(this.globalization(key));
            return;
        }

        if (this.data.hasOwnProperty(key)) {
            const data = this.globalization(this.data[key]);
            done && done(data);
            return;
        }
        //字典是页面的配料，不弹加载遮罩；同一个字典同时被多处要时只发一次请求（不缓存结果，编辑后再取仍是最新）
        this.pending ??= new Map();
        const waiting = this.pending.get(key);
        if (waiting) {
            done && waiting.push(done);
            return;
        }
        const callbacks = done ? [done] : [];
        this.pending.set(key, callbacks);
        util.post({
            url: this.dictUrl + key,
            data: {},
            loader: false,
            done: res => {
                this.pending.delete(key);
                let failure = null;
                callbacks.forEach(call => {
                    try {
                        call(this.globalization(res.data));
                    } catch (e) {
                        failure ??= e;
                    }
                });
                if (failure) {
                    throw failure;
                }
            },
            error: res => {
                this.pending.delete(key);
                //code 200 说明是回调里出错，提示与 util.post 默认一致
                message.error(res?.code === 200 ? "服务器数据返回错误，可通过F12查看浏览器错误并且反馈给维护人员" : res?.msg);
            },
            fail: (xhr, status) => {
                this.pending.delete(key);
                status !== 'abort' && message.error(util.httpFailure(xhr).msg);
            }
        });
    }

    globalization(data) {
        let list = [...data];
        for (let i = 0; i < list.length; i++) {
            list[i] = {...list[i]};
            list[i]['name'] = i18n(list[i]['name']);
        }
        return list;
    }
}