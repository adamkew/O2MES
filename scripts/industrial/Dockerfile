FROM o2mes/virtual-plant:1
RUN python -m pip install --no-cache-dir --disable-pip-version-check \
    asyncua==2.1.0 pymodbus==3.8.6 amqtt==0.12.1
ENV HOME=/tmp
CMD ["python","-u","/driver/line.py"]
